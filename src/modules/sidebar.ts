import { getAttachPdfPrompt, type InsertionMode } from "./prompt-settings";
import { getShortcutConfigs, type ShortcutConfig } from "./shortcut-settings";

const NS_XUL = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";
const PREF_KEY_SIDEBAR_WIDTH = "extensions.zotero-gemini.sidebar-width";
const PREF_KEY_ACTIVE_PROVIDER = "extensions.zotero-gemini.active-provider";
const BROWSER_BRIDGE_MESSAGE = "ZoteroGemini:BrowserBridge";
const BROWSER_BRIDGE_CONFIG_MESSAGE = "ZoteroGemini:ShortcutConfig";
const DEFAULT_SIDEBAR_WIDTH = 400;
const MIN_SIDEBAR_WIDTH = 280;
const MIN_CONTENT_WIDTH = 320;

type ProviderKey = "gemini" | "chatgpt";
type SidebarActionKey = "attach-pdf";

type ProviderAdapter = {
    label: string;
    url: string;
    composerSelectors: string[];
};

const PROVIDERS: Record<ProviderKey, ProviderAdapter> = {
    gemini: {
        label: "Gemini",
        url: "https://gemini.google.com",
        composerSelectors: [
            'rich-textarea [contenteditable="true"]',
            'div[contenteditable="true"][data-lexical-editor="true"]',
            ".ql-editor",
            'textarea[data-id="root"]',
            "rich-textarea",
            '[contenteditable="true"]',
            "textarea",
            'input[type="text"]',
        ],
    },
    chatgpt: {
        label: "ChatGPT",
        url: "https://chatgpt.com",
        composerSelectors: [
            "#prompt-textarea",
            'form [contenteditable="true"][translate="no"]',
            'form [contenteditable="true"]',
            '[data-testid="composer-text-input"]',
            "textarea",
            'input[type="text"]',
        ],
    },
};

const PROVIDER_ORDER: ProviderKey[] = ["gemini", "chatgpt"];

export class SidebarView {
    private win: _ZoteroTypes.MainWindow;
    private containerId = "zotero-gemini-sidebar-container";
    private providerDeckId = "zotero-gemini-provider-deck";
    private providerDockId = "zotero-gemini-provider-dock";
    private contextMenuPopupsetId = "contentAreaContextSet";
    private contextMenuId = "contentAreaContextMenu";
    private sidebarWidth = DEFAULT_SIDEBAR_WIDTH;
    private activeProvider: ProviderKey = "gemini";
    private originalContentMargins?: { left: string; right: string };
    private resizeMoveHandler?: (event: MouseEvent) => void;
    private resizeUpHandler?: () => void;
    private resizeStartX = 0;
    private resizeStartWidth = DEFAULT_SIDEBAR_WIDTH;
    private actionQueue = Promise.resolve();

    constructor(win: _ZoteroTypes.MainWindow) {
        this.win = win;
        this.sidebarWidth = this.loadSidebarWidth();
        this.activeProvider = this.loadActiveProvider();
    }

    public async init() {
        this.render();
    }

    public toggle(forceShow = false) {
        const container = this.getContainer();
        if (!container) return;

        const shouldShow = forceShow || container.style.display === "none";
        if (shouldShow) {
            this.setSidebarWidth(this.sidebarWidth, false);
            container.style.display = "flex";
            this.applyContentOffset(true);
            this.updateProviderUI();
        } else {
            container.style.display = "none";
            this.applyContentOffset(false);
        }
        this.updateFloatingControls();
    }

    public switchProvider(provider: ProviderKey, focus = false) {
        if (!this.isProviderKey(provider)) return;

        this.activeProvider = provider;
        this.saveActiveProvider();
        this.updateProviderUI();
        this.updateFloatingControls();

        if (focus && this.isVisible()) {
            this.getBrowser(provider)?.focus();
        }
    }

    public cycleProvider(focus = true) {
        const currentIndex = PROVIDER_ORDER.indexOf(this.activeProvider);
        const nextProvider = PROVIDER_ORDER[(currentIndex + 1) % PROVIDER_ORDER.length];
        this.switchProvider(nextProvider, focus);
    }

    public injectPrompt(text: string, insertionMode: InsertionMode = "replace") {
        return this.runSerialized(async () => {
            this.toggle(true);
            await this.performPromptInjection(text, this.activeProvider, insertionMode);
        });
    }

    public refreshShortcutConfig() {
        PROVIDER_ORDER.forEach((provider) => {
            this.pushShortcutConfigToBrowser(this.getBrowser(provider));
        });
    }

    public attachActivePDF() {
        return this.runSerialized(async () => {
            try {
                const reader = this.getActiveReader();
                if (!reader) {
                    this.win.alert("Open a PDF tab first.");
                    return;
                }

                const itemID = reader.itemID || reader.item?.id;
                if (!itemID) {
                    this.win.alert("The active reader is not linked to a PDF item.");
                    return;
                }

                const item = Zotero.Items.get(itemID);
                const path = await item.getFilePathAsync();
                if (!path) {
                    this.win.alert("Could not find the local PDF file path.");
                    return;
                }

                const provider = this.activeProvider;
                const browser = this.getBrowser(provider);
                if (!browser) return;

                this.toggle(true);
                await this.performPromptInjection(this.getActionPrompt("attach-pdf"), provider, "replace");
                await this.delay(120);
                await this.pastePdfAttachment(path, provider);
            } catch (error) {
                Zotero.debug("[AI Sidebar] Attach PDF failed: " + error);
            }
        });
    }

    public remove() {
        this.stopResize();
        this.applyContentOffset(false);
        PROVIDER_ORDER.forEach((provider) => {
            const browser = this.getBrowser(provider);
            this.unregisterBrowserShortcutBridge(browser);
            this.unregisterBrowserMouseContextMenu(browser);
        });
        this.getContainer()?.remove();
        this.getProviderDock()?.remove();
        this.win.document.getElementById(this.contextMenuPopupsetId)?.remove();
    }

    private render() {
        const doc = this.win.document;
        if (doc.getElementById(this.containerId)) return;

        const host = this.getSidebarHost();
        if (!host) {
            Zotero.debug("[AI Sidebar] Sidebar mount target not found.");
            return;
        }

        this.ensureContextMenu();

        const container = doc.createElementNS(NS_XUL, "vbox") as any;
        container.id = this.containerId;
        container.style.cssText = this.buildContainerStyle();
        container.addEventListener("keydown", (event: KeyboardEvent) => this.handleSidebarKeydown(event), true);

        const deck = doc.createElementNS(NS_XUL, "deck") as any;
        deck.id = this.providerDeckId;
        deck.setAttribute("flex", "1");
        deck.style.cssText = "flex:1; min-height:0; background:#fff; height:100%;";
        PROVIDER_ORDER.forEach((provider) => {
            const browser = doc.createElementNS(NS_XUL, "browser") as any;
            browser.id = this.getProviderBrowserId(provider);
            browser.setAttribute("type", "content");
            browser.setAttribute("remote", "true");
            browser.setAttribute("maychangeremoteness", "true");
            browser.setAttribute("disableglobalhistory", "true");
            browser.setAttribute("context", this.contextMenuId);
            browser.setAttribute("flex", "1");
            browser.setAttribute("src", PROVIDERS[provider].url);
            browser.style.cssText = "flex:1; min-height:0; border:none; background:#fff; pointer-events:auto; -moz-window-dragging:no-drag;";
            this.registerBrowserShortcutBridge(browser, provider);
            this.registerBrowserMouseContextMenu(browser, provider);
            deck.appendChild(browser);
        });
        container.appendChild(deck);

        const resizeHandle = doc.createElementNS(NS_XUL, "vbox") as any;
        resizeHandle.style.cssText = `
            position: absolute;
            top: 0;
            left: -3px;
            bottom: 0;
            width: 6px;
            cursor: ew-resize;
            background: transparent;
            z-index: 1002;
        `;
        resizeHandle.addEventListener("mousedown", (event: MouseEvent) => this.startResize(event), true);
        container.appendChild(resizeHandle);

        host.appendChild(container);

        const providerDock = doc.createElementNS(NS_XUL, "vbox") as any;
        providerDock.id = this.providerDockId;
        providerDock.style.cssText = this.buildProviderDockStyle();
        PROVIDER_ORDER.forEach((provider) => {
            const button = doc.createElementNS(NS_XUL, "button") as any;
            button.id = this.getProviderButtonId(provider);
            button.setAttribute("label", provider === "gemini" ? "GEM" : "GPT");
            button.setAttribute("tooltiptext", PROVIDERS[provider].label);
            button.style.cssText = this.buildProviderButtonStyle(provider === this.activeProvider);
            button.addEventListener("command", () => {
                this.toggle(true);
                this.switchProvider(provider, true);
            }, true);
            providerDock.appendChild(button);
        });
        host.appendChild(providerDock);

        container.style.display = "none";
        this.updateProviderUI();
        this.refreshShortcutConfig();
        this.updateFloatingControls();
    }

    private getSidebarHost() {
        const doc = this.win.document;
        return doc.getElementById("zotero-pane-stack") || doc.getElementById("zotero-window-stack") || doc.documentElement;
    }

    private ensureContextMenu() {
        const doc = this.win.document;
        if (doc.getElementById(this.contextMenuPopupsetId)) {
            return;
        }

        const popupset = doc.createElementNS(NS_XUL, "popupset") as any;
        popupset.id = this.contextMenuPopupsetId;

        const menu = doc.createElementNS(NS_XUL, "menupopup") as any;
        menu.id = this.contextMenuId;
        menu.addEventListener("popupshowing", () => this.updateContextMenuCommands(), true);

        this.appendContextMenuItem(doc, menu, "cmd_cut", "剪切");
        this.appendContextMenuItem(doc, menu, "cmd_copy", "复制");
        this.appendContextMenuItem(doc, menu, "cmd_paste", "粘贴");
        this.appendContextMenuItem(doc, menu, "cmd_selectAll", "全选");
        menu.appendChild(doc.createElementNS(NS_XUL, "menuseparator"));
        this.appendContextMenuActionItem(doc, menu, "刷新网页", () => this.reloadActiveBrowser());

        popupset.appendChild(menu);
        (doc.documentElement || doc).appendChild(popupset);
    }

    private appendContextMenuItem(doc: Document, menu: any, command: string, label: string) {
        const item = doc.createElementNS(NS_XUL, "menuitem") as any;
        item.setAttribute("label", label);
        item.setAttribute("command", command);
        menu.appendChild(item);
    }

    private appendContextMenuActionItem(doc: Document, menu: any, label: string, handler: () => void) {
        const item = doc.createElementNS(NS_XUL, "menuitem") as any;
        item.setAttribute("label", label);
        item.addEventListener("command", handler, true);
        menu.appendChild(item);
    }

    private updateContextMenuCommands() {
        const commandNames = [
            "cmd_cut",
            "cmd_copy",
            "cmd_paste",
            "cmd_selectAll",
        ];

        try {
            (this.win as any).goUpdateGlobalEditMenuItems?.(true);
            commandNames.forEach((command) => (this.win as any).goUpdateCommand?.(command));
        } catch (error) {
            Zotero.debug("[AI Sidebar] Failed to update context menu commands: " + error);
        }
    }

    private openContextMenuAt(offsetX: number, offsetY: number, provider: ProviderKey) {
        const browser = this.getBrowser(provider);
        const menu = this.win.document.getElementById(this.contextMenuId) as any;
        if (!browser || !menu) {
            return;
        }

        const rect = browser.getBoundingClientRect?.();
        const baseScreenX = typeof (this.win as any).mozInnerScreenX === "number"
            ? (this.win as any).mozInnerScreenX
            : this.win.screenX;
        const baseScreenY = typeof (this.win as any).mozInnerScreenY === "number"
            ? (this.win as any).mozInnerScreenY
            : this.win.screenY;
        const screenX = baseScreenX + (rect?.left || 0) + offsetX;
        const screenY = baseScreenY + (rect?.top || 0) + offsetY;

        this.switchProvider(provider, false);
        browser.focus();
        this.updateContextMenuCommands();

        try {
            menu.hidePopup?.();
        } catch (error) {
        }

        this.win.setTimeout(() => {
            try {
                menu.openPopupAtScreen(Math.round(screenX), Math.round(screenY), true);
            } catch (error) {
                Zotero.debug("[AI Sidebar] Failed to open context menu: " + error);
            }
        }, 180);
    }

    private reloadActiveBrowser() {
        const browser = this.getBrowser();
        if (!browser) {
            return;
        }

        try {
            if (typeof browser.reload === "function") {
                browser.reload();
                return;
            }

            const Ci = this.win.Components.interfaces as any;
            browser.webNavigation?.reload?.(Ci.nsIWebNavigation.LOAD_FLAGS_NONE);
        } catch (error) {
            Zotero.debug("[AI Sidebar] Failed to reload browser: " + error);
        }
    }

    private buildContainerStyle() {
        return `
            position: fixed;
            top: 0;
            right: 0;
            bottom: 0;
            height: 100%;
            width: ${this.sidebarWidth}px;
            min-width: ${this.sidebarWidth}px;
            background-color: var(--zotero-item-pane-background, #fff);
            border-left: 1px solid #999;
            box-shadow: -4px 0 15px rgba(0,0,0,0.2);
            display: flex;
            flex-direction: column;
            min-height: 0;
            overflow: hidden;
            pointer-events: auto;
            -moz-window-dragging: no-drag;
            z-index: 2147483647;
        `;
    }

    private buildProviderDockStyle() {
        return `
            position: fixed;
            bottom: 24px;
            display: flex;
            flex-direction: column;
            gap: 1px;
            padding: 0;
            background: transparent;
            pointer-events: auto;
            -moz-window-dragging: no-drag;
            z-index: 2147483646;
        `;
    }

    private buildProviderButtonStyle(active: boolean) {
        return `
            width: 16px;
            min-width: 16px;
            height: 44px;
            margin: 0;
            padding: 0;
            border: none;
            border-radius: 4px 0 0 4px;
            background: ${active ? "rgba(0, 0, 0, 0.75)" : "rgba(0, 0, 0, 0.08)"};
            color: ${active ? "#fff" : "rgba(0, 0, 0, 0.45)"};
            font-size: 9px;
            font-weight: 800;
            font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
            writing-mode: vertical-rl;
            text-orientation: upright;
            letter-spacing: 1px;
            cursor: pointer;
            transition: all 0.2s ease;
            display: flex;
            align-items: center;
            justify-content: center;
            box-shadow: -1px 0 3px rgba(0, 0, 0, 0.05);
            backdrop-filter: blur(8px);
        `;
    }

    private updateFloatingControls() {
        const visible = this.isVisible();
        const dockRight = visible ? this.sidebarWidth : 0;

        const providerDock = this.getProviderDock();
        if (providerDock) {
            providerDock.style.display = "flex";
            providerDock.style.right = `${dockRight}px`;
        }
    }

    private updateProviderUI() {
        const deck = this.getProviderDeck();
        if (deck) {
            deck.selectedIndex = PROVIDER_ORDER.indexOf(this.activeProvider);
        }

        PROVIDER_ORDER.forEach((provider) => {
            const button = this.win.document.getElementById(this.getProviderButtonId(provider)) as HTMLElement | null;
            if (!button) return;

            const active = provider === this.activeProvider;
            button.setAttribute("style", this.buildProviderButtonStyle(active));
        });
    }

    private applyContentOffset(visible: boolean) {
        const target = this.getContentOffsetTarget();
        if (!target) return;

        if (!this.originalContentMargins) {
            this.originalContentMargins = {
                left: target.style.marginLeft,
                right: target.style.marginRight,
            };
        }

        if (visible) {
            if (this.isRTL()) {
                target.style.marginLeft = `${this.sidebarWidth}px`;
                target.style.marginRight = this.originalContentMargins.right;
            } else {
                target.style.marginRight = `${this.sidebarWidth}px`;
                target.style.marginLeft = this.originalContentMargins.left;
            }
            return;
        }

        target.style.marginLeft = this.originalContentMargins.left;
        target.style.marginRight = this.originalContentMargins.right;
    }

    private getContentOffsetTarget() {
        return this.win.document.getElementById("appcontent") as HTMLElement | null;
    }

    private getContainer() {
        return this.win.document.getElementById(this.containerId) as HTMLElement | null;
    }

    private getProviderDeck() {
        return this.win.document.getElementById(this.providerDeckId) as any;
    }

    private getProviderDock() {
        return this.win.document.getElementById(this.providerDockId) as HTMLElement | null;
    }

    private getProviderButtonId(provider: ProviderKey) {
        return `zotero-gemini-provider-button-${provider}`;
    }

    private getProviderBrowserId(provider: ProviderKey) {
        return `zotero-gemini-provider-browser-${provider}`;
    }

    private isProviderKey(value: string): value is ProviderKey {
        return PROVIDER_ORDER.includes(value as ProviderKey);
    }

    private isRTL() {
        return this.win.document.documentElement?.getAttribute("dir") === "rtl";
    }

    private isVisible() {
        const container = this.getContainer();
        return Boolean(container && container.style.display !== "none");
    }

    private startResize(event: MouseEvent) {
        if (event.button !== 0) return;

        event.preventDefault();
        event.stopPropagation();

        this.resizeStartX = event.screenX;
        this.resizeStartWidth = this.sidebarWidth;
        this.resizeMoveHandler = (moveEvent: MouseEvent) => this.handleResize(moveEvent);
        this.resizeUpHandler = () => this.stopResize();

        this.win.addEventListener("mousemove", this.resizeMoveHandler, true);
        this.win.addEventListener("mouseup", this.resizeUpHandler, true);
        this.win.document.documentElement.style.cursor = "ew-resize";
    }

    private handleResize(event: MouseEvent) {
        event.preventDefault();
        event.stopPropagation();

        const delta = this.resizeStartX - event.screenX;
        this.setSidebarWidth(this.resizeStartWidth + delta);
    }

    private stopResize() {
        if (this.resizeMoveHandler) {
            this.win.removeEventListener("mousemove", this.resizeMoveHandler, true);
            this.resizeMoveHandler = undefined;
        }
        if (this.resizeUpHandler) {
            this.win.removeEventListener("mouseup", this.resizeUpHandler, true);
            this.resizeUpHandler = undefined;
        }
        this.win.document.documentElement.style.cursor = "";
    }

    private setSidebarWidth(width: number, persist = true) {
        this.sidebarWidth = this.clampSidebarWidth(width);

        const container = this.getContainer();
        if (container) {
            container.style.width = `${this.sidebarWidth}px`;
            container.style.minWidth = `${this.sidebarWidth}px`;
        }

        this.updateFloatingControls();

        if (this.isVisible()) {
            this.applyContentOffset(true);
        }

        if (persist) {
            this.saveSidebarWidth();
        }
    }

    private clampSidebarWidth(width: number) {
        const maxWidth = Math.max(MIN_SIDEBAR_WIDTH, this.win.innerWidth - MIN_CONTENT_WIDTH);
        return Math.max(MIN_SIDEBAR_WIDTH, Math.min(Math.round(width), maxWidth));
    }

    private loadSidebarWidth() {
        try {
            const value = Zotero.Prefs.get(PREF_KEY_SIDEBAR_WIDTH);
            if (typeof value === "number" && Number.isFinite(value)) {
                return this.clampSidebarWidth(value);
            }
        } catch (error) {
            Zotero.debug("[AI Sidebar] Failed to load sidebar width: " + error);
        }

        return DEFAULT_SIDEBAR_WIDTH;
    }

    private saveSidebarWidth() {
        try {
            Zotero.Prefs.set(PREF_KEY_SIDEBAR_WIDTH, this.sidebarWidth);
        } catch (error) {
            Zotero.debug("[AI Sidebar] Failed to save sidebar width: " + error);
        }
    }

    private loadActiveProvider() {
        try {
            const value = Zotero.Prefs.get(PREF_KEY_ACTIVE_PROVIDER);
            if (typeof value === "string" && this.isProviderKey(value)) {
                return value;
            }
        } catch (error) {
            Zotero.debug("[AI Sidebar] Failed to load active provider: " + error);
        }

        return "gemini";
    }

    private saveActiveProvider() {
        try {
            Zotero.Prefs.set(PREF_KEY_ACTIVE_PROVIDER, this.activeProvider);
        } catch (error) {
            Zotero.debug("[AI Sidebar] Failed to save active provider: " + error);
        }
    }

    private getBrowser(provider: ProviderKey = this.activeProvider) {
        return this.win.document.getElementById(this.getProviderBrowserId(provider)) as any;
    }

    private getProvider(provider: ProviderKey = this.activeProvider) {
        return PROVIDERS[provider];
    }

    private getActiveReader() {
        const currentTabId = this.win.Zotero_Tabs?.selectedID;
        if (currentTabId) {
            const currentReader = (Zotero.Reader as any).getByTabID?.(currentTabId);
            if (currentReader && this.readerBelongsToWindow(currentReader)) {
                return currentReader;
            }
        }

        const activeReader = (Zotero.Reader as any).activeReader;
        if (activeReader && this.readerBelongsToWindow(activeReader)) {
            return activeReader;
        }

        const allReaders = ((Zotero.Reader as any)._readers || []) as any[];
        return allReaders.find((reader) => this.readerBelongsToWindow(reader)) || null;
    }

    private readerBelongsToWindow(reader: any) {
        return reader?._window === this.win || reader?._iframeWindow?.top === this.win;
    }

    private encodeForFrameScript(value: string) {
        const utf8 = unescape(encodeURIComponent(value));
        return btoa(utf8);
    }

    private runSerialized<T>(task: () => Promise<T>) {
        const run = this.actionQueue.then(task, task);
        this.actionQueue = run.then(() => undefined, () => undefined);
        return run;
    }

    private getActionPrompt(action: SidebarActionKey) {
        if (action === "attach-pdf") {
            return getAttachPdfPrompt();
        }
        return getAttachPdfPrompt();
    }

    private async performPromptInjection(text: string, provider: ProviderKey, insertionMode: InsertionMode) {
        const browser = this.getBrowser(provider);
        if (!browser) return;

        browser.focus();
        await this.delay(80);
        const ok = this.dispatchFrameScript(this.buildTextInjectionScript(provider, text, insertionMode), provider);
        if (!ok) {
            Zotero.debug(`[AI Sidebar] Failed to dispatch text injection script for ${provider}.`);
            return;
        }
        await this.delay(160);
    }

    private registerBrowserShortcutBridge(browser: any, provider: ProviderKey) {
        const mm = browser?.messageManager || browser?.frameLoader?.messageManager;
        if (!mm || browser?.__zoteroGeminiShortcutListener) return;

        const listener = (message: { data?: { action?: string; clientX?: number; clientY?: number } }) => {
            const action = message.data?.action;
            if (action === "toggle") {
                this.switchProvider(provider, false);
                this.toggle();
                return;
            }
            if (action === "attach-pdf") {
                this.switchProvider(provider, false);
                this.toggle(true);
                void this.attachActivePDF();
                return;
            }
            if (action === "cycle-provider") {
                this.switchProvider(provider, false);
                this.toggle(true);
                this.cycleProvider(true);
                return;
            }
            if (action === "open-context-menu") {
                this.openContextMenuAt(
                    Number(message.data?.clientX || 0),
                    Number(message.data?.clientY || 0),
                    provider,
                );
            }
        };

        mm.addMessageListener(BROWSER_BRIDGE_MESSAGE, listener);
        browser.__zoteroGeminiShortcutListener = listener;
        mm.loadFrameScript(this.buildBrowserShortcutBridgeScript(), true);
        this.pushShortcutConfigToBrowser(browser);
    }

    private unregisterBrowserShortcutBridge(browser: any) {
        const mm = browser?.messageManager || browser?.frameLoader?.messageManager;
        const listener = browser?.__zoteroGeminiShortcutListener;
        if (!mm || !listener) return;

        mm.removeMessageListener(BROWSER_BRIDGE_MESSAGE, listener);
        delete browser.__zoteroGeminiShortcutListener;
    }

    private registerBrowserMouseContextMenu(browser: any, provider: ProviderKey) {
        if (!browser || browser.__zoteroGeminiMouseContextMenuListener) {
            return;
        }

        const listener = (event: MouseEvent) => {
            if (event.button !== 2) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();

            const rect = browser.getBoundingClientRect?.();
            const offsetX = rect ? event.clientX - rect.left : event.clientX;
            const offsetY = rect ? event.clientY - rect.top : event.clientY;
            this.openContextMenuAt(offsetX, offsetY, provider);
        };

        browser.addEventListener("mousedown", listener, true);
        browser.addEventListener("contextmenu", listener, true);
        browser.__zoteroGeminiMouseContextMenuListener = listener;
    }

    private unregisterBrowserMouseContextMenu(browser: any) {
        const listener = browser?.__zoteroGeminiMouseContextMenuListener;
        if (!browser || !listener) {
            return;
        }

        browser.removeEventListener("mousedown", listener, true);
        browser.removeEventListener("contextmenu", listener, true);
        delete browser.__zoteroGeminiMouseContextMenuListener;
    }

    private dispatchFrameScript(script: string, provider: ProviderKey = this.activeProvider) {
        try {
            const browser = this.getBrowser(provider);
            const mm = browser?.messageManager || browser?.frameLoader?.messageManager;
            if (!mm) return false;

            const dataUri = "data:text/javascript," + encodeURIComponent(script);
            mm.loadFrameScript(dataUri, false);
            return true;
        } catch (error) {
            Zotero.debug("[AI Sidebar] Frame script dispatch error: " + error);
            return false;
        }
    }

    private pushShortcutConfigToBrowser(browser: any) {
        try {
            const mm = browser?.messageManager || browser?.frameLoader?.messageManager;
            if (!mm) {
                return;
            }
            mm.sendAsyncMessage(BROWSER_BRIDGE_CONFIG_MESSAGE, this.getShortcutConfigForBridge());
        } catch (error) {
            Zotero.debug("[AI Sidebar] Failed to push shortcut config: " + error);
        }
    }

    private getShortcutConfigForBridge() {
        return getShortcutConfigs();
    }

    private matchShortcutEvent(event: KeyboardEvent, shortcut: ShortcutConfig) {
        const eventKey = this.normalizeShortcutEventKey(event.key);
        if (!eventKey || eventKey !== shortcut.key) {
            return false;
        }

        const required = new Set(shortcut.modifiers);
        const accelPressed = this.win.navigator.platform.includes("Mac") ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
        if (accelPressed !== required.has("accel")) {
            return false;
        }
        if (event.shiftKey !== required.has("shift")) {
            return false;
        }
        if (event.altKey !== required.has("alt")) {
            return false;
        }

        return true;
    }

    private normalizeShortcutEventKey(key: string) {
        if (!key) {
            return "";
        }
        if (key.length === 1) {
            return key.toUpperCase();
        }
        if (/^f\d+$/i.test(key)) {
            return key.toUpperCase();
        }
        if (key === "PageUp" || key === "PageDown" || key === "Tab") {
            return key;
        }
        return key[0].toUpperCase() + key.slice(1);
    }

    private handleSidebarKeydown(event: KeyboardEvent) {
        const shortcut = getShortcutConfigs()["cycle-provider"];
        if (!this.matchShortcutEvent(event, shortcut)) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        this.cycleProvider(true);
    }

    private async pastePdfAttachment(path: string, provider: ProviderKey = this.activeProvider) {
        const browser = this.getBrowser(provider);
        if (!browser) return;

        this.writeFileToClipboard(path);
        await this.delay(200);
        browser.focus();
        const controller = this.win.document.commandDispatcher?.getControllerForCommand("cmd_paste");
        controller?.doCommand("cmd_paste");
        await this.delay(300);
    }

    private writeFileToClipboard(path: string) {
        const { Cc, Ci, clip } = this.getClipboardContext();
        const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
        file.initWithPath(path);

        const transferable = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
        if (transferable.init) transferable.init(null);
        transferable.addDataFlavor("application/x-moz-file");
        transferable.setTransferData("application/x-moz-file", file);
        clip.setData(transferable, null, Ci.nsIClipboard.kGlobalClipboard);
    }

    private getClipboardContext() {
        const Cc = this.win.Components.classes as any;
        const Ci = this.win.Components.interfaces as any;
        const clip = Cc["@mozilla.org/widget/clipboard;1"].getService(Ci.nsIClipboard);
        return { Cc, Ci, clip };
    }

    private delay(ms: number) {
        return new Promise<void>((resolve) => this.win.setTimeout(resolve, ms));
    }

    private buildTextInjectionScript(provider: ProviderKey, text: string, insertionMode: InsertionMode) {
        const requestId = Date.now();
        const textB64 = this.encodeForFrameScript(text);
        const configB64 = this.encodeForFrameScript(JSON.stringify({
            provider,
            selectors: this.getProvider(provider).composerSelectors,
            insertionMode,
        }));

        return `
            (function(global) {
                const requestId = ${requestId};
                if (global.__zoteroGeminiLastTextRequest && global.__zoteroGeminiLastTextRequest >= requestId) {
                    return;
                }
                global.__zoteroGeminiLastTextRequest = requestId;

                const decodeText = (b64) => decodeURIComponent(escape(atob(b64)));
                const targetText = decodeText("${textB64}");
                const config = JSON.parse(decodeText("${configB64}"));
                const insertionMode = config.insertionMode === "append" ? "append" : "replace";
                const isChatGPT = config.provider === "chatgpt";

                const getDocument = () => {
                    if (typeof content !== "undefined" && content.document) {
                        return content.document;
                    }
                    return typeof document !== "undefined" ? document : null;
                };

                const normalizeText = (value) => String(value || "")
                    .replace(/\\r\\n/g, "\\n")
                    .replace(/\\u00a0/g, " ")
                    .replace(/[ \\t]+\\n/g, "\\n")
                    .trim();

                const escapeHtml = (value) => String(value || "").replace(/[&<>"']/g, (char) => {
                    if (char === "&") return "&amp;";
                    if (char === "<") return "&lt;";
                    if (char === ">") return "&gt;";
                    if (char === '"') return "&quot;";
                    return "&#39;";
                });

                const isVisible = (element) => {
                    if (!element || !element.ownerDocument?.defaultView) {
                        return false;
                    }
                    const style = element.ownerDocument.defaultView.getComputedStyle(element);
                    if (!style || style.display === "none" || style.visibility === "hidden") {
                        return false;
                    }
                    const rect = element.getBoundingClientRect();
                    return rect.width > 0 && rect.height > 0;
                };

                const isDisabled = (element) => Boolean(
                    element?.hasAttribute?.("disabled")
                    || element?.getAttribute?.("aria-disabled") === "true"
                    || element?.getAttribute?.("contenteditable") === "false"
                );

                const focusElement = (element) => {
                    if (!element) return;
                    try {
                        element.focus({ preventScroll: true });
                    } catch (error) {
                        try {
                            element.focus();
                        } catch (focusError) {
                        }
                    }
                    if (!isChatGPT) {
                        try {
                            element.click();
                        } catch (error) {
                        }
                    }
                };

                const resolveComposerRoot = (element) => {
                    if (!element) return null;

                    if (element.matches?.("input, textarea, [contenteditable=\\"true\\"], .ql-editor, [data-lexical-editor=\\"true\\"]")) {
                        return element;
                    }

                    if (element.matches?.("rich-textarea")) {
                        return element.querySelector?.('textarea, [contenteditable="true"], .ql-editor, [data-lexical-editor="true"]') || element;
                    }

                    const nested = element.querySelector?.('textarea, [contenteditable="true"], .ql-editor, [data-lexical-editor="true"]');
                    if (nested) {
                        return nested;
                    }

                    const closest = element.closest?.('textarea, [contenteditable="true"], .ql-editor, [data-lexical-editor="true"], rich-textarea');
                    if (!closest) {
                        return element;
                    }

                    if (closest.matches?.("rich-textarea")) {
                        return closest.querySelector?.('textarea, [contenteditable="true"], .ql-editor, [data-lexical-editor="true"]') || closest;
                    }

                    return closest;
                };

                const getComposerCandidates = (doc) => {
                    const candidates = [];
                    const seen = new Set();
                    for (const selector of config.selectors || []) {
                        const nodes = Array.from(doc.querySelectorAll(selector));
                        for (const node of nodes) {
                            const candidate = resolveComposerRoot(node);
                            if (!candidate || seen.has(candidate) || !isVisible(candidate) || isDisabled(candidate)) {
                                continue;
                            }
                            seen.add(candidate);
                            candidates.push(candidate);
                        }
                    }
                    return candidates;
                };

                const readComposerText = (element) => {
                    if (!element) return "";
                    if ("value" in element && typeof element.value === "string") {
                        return element.value;
                    }
                    return element.innerText || element.textContent || "";
                };

                const mergeComposerText = (currentText, nextText) => {
                    const existing = String(currentText || "").replace(/\\r\\n/g, "\\n");
                    const incoming = String(nextText || "").replace(/\\r\\n/g, "\\n");

                    if (insertionMode !== "append") {
                        return incoming;
                    }
                    if (!existing) {
                        return incoming;
                    }
                    if (!incoming) {
                        return existing;
                    }
                    if (/[ \\t\\n]$/.test(existing) || /^[ \\t\\n]/.test(incoming)) {
                        return existing + incoming;
                    }
                    return existing + "\\n\\n" + incoming;
                };

                const dispatchInputEvents = (
                    element,
                    inputType = isChatGPT ? "insertText" : "insertReplacementText",
                    eventData = targetText,
                ) => {
                    if (!isChatGPT) {
                        try {
                            element.dispatchEvent(new InputEvent("beforeinput", {
                                bubbles: true,
                                cancelable: true,
                                data: eventData,
                                inputType,
                            }));
                        } catch (error) {
                        }
                    }

                    try {
                        element.dispatchEvent(new InputEvent("input", {
                            bubbles: true,
                            data: eventData,
                            inputType,
                        }));
                    } catch (error) {
                        element.dispatchEvent(new Event("input", { bubbles: true }));
                    }

                    if (!isChatGPT) {
                        element.dispatchEvent(new Event("change", { bubbles: true }));
                    }
                };

                const setNativeValue = (element, value) => {
                    const prototype = Object.getPrototypeOf(element);
                    const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, "value");
                    if (descriptor && typeof descriptor.set === "function") {
                        descriptor.set.call(element, value);
                    } else {
                        element.value = value;
                    }
                };

                const setPlainValue = (element, value) => {
                    if (!("value" in element)) {
                        return false;
                    }

                    focusElement(element);
                    setNativeValue(element, value);
                    if (typeof element.setSelectionRange === "function") {
                        element.setSelectionRange(value.length, value.length);
                    }
                    dispatchInputEvents(element, isChatGPT ? "insertText" : "insertReplacementText", value);
                    return normalizeText(readComposerText(element)) === normalizeText(value);
                };

                const getSelection = (doc) => doc?.defaultView?.getSelection?.() || null;

                const selectElementContents = (doc, element) => {
                    const selection = getSelection(doc);
                    if (!selection) {
                        return false;
                    }

                    try {
                        const range = doc.createRange();
                        range.selectNodeContents(element);
                        selection.removeAllRanges();
                        selection.addRange(range);
                        return true;
                    } catch (error) {
                        return false;
                    }
                };

                const placeCaretAtEnd = (doc, element) => {
                    const selection = getSelection(doc);
                    if (!selection) return;

                    try {
                        const range = doc.createRange();
                        range.selectNodeContents(element);
                        range.collapse(false);
                        selection.removeAllRanges();
                        selection.addRange(range);
                    } catch (error) {
                    }
                };

                const tryExecCommandInsert = (doc, element, value) => {
                    focusElement(element);
                    if (!selectElementContents(doc, element) || typeof doc.execCommand !== "function") {
                        return false;
                    }

                    try {
                        if (doc.execCommand("insertText", false, value)) {
                            if (!isChatGPT) {
                                dispatchInputEvents(element, "insertText", value);
                            } else {
                                placeCaretAtEnd(doc, element);
                            }
                            return normalizeText(readComposerText(element)) === normalizeText(value);
                        }
                    } catch (error) {
                    }

                    return false;
                };

                const replaceRichTextContents = (doc, element, value) => {
                    focusElement(element);

                    const shouldUseParagraphBlocks = Boolean(
                        config.provider === "chatgpt"
                        || element.id === "prompt-textarea"
                        || element.classList?.contains("ProseMirror")
                        || element.querySelector?.("p")
                    );

                    if (shouldUseParagraphBlocks) {
                        const lines = value.split(/\\n/);
                        element.innerHTML = lines.map((line) => {
                            return line ? "<p>" + escapeHtml(line) + "</p>" : "<p><br></p>";
                        }).join("");
                    } else {
                        element.textContent = value;
                    }

                    placeCaretAtEnd(doc, element);
                    dispatchInputEvents(element, isChatGPT ? "insertText" : "insertReplacementText", value);
                    return normalizeText(readComposerText(element)) === normalizeText(value);
                };

                const setRichValue = (doc, element, value) => {
                    if (tryExecCommandInsert(doc, element, value)) {
                        return true;
                    }

                    return replaceRichTextContents(doc, element, value);
                };

                const tryInject = () => {
                    const doc = getDocument();
                    if (!doc) return false;

                    const candidates = getComposerCandidates(doc);
                    for (const candidate of candidates) {
                        const mergedText = mergeComposerText(readComposerText(candidate), targetText);
                        if (setPlainValue(candidate, mergedText) || setRichValue(doc, candidate, mergedText)) {
                            return true;
                        }
                    }

                    return false;
                };

                if (tryInject()) {
                    return;
                }

                let attempts = 0;
                const timer = setInterval(() => {
                    attempts += 1;
                    if (tryInject() || attempts >= 60) {
                        clearInterval(timer);
                    }
                }, 250);
            })(this);
        `;
    }

    private buildBrowserShortcutBridgeScript() {
        const shortcutConfigB64 = this.encodeForFrameScript(JSON.stringify(this.getShortcutConfigForBridge()));
        const script = `
            (function(global) {
                if (global.__zoteroGeminiShortcutBridgeInstalled) {
                    return;
                }
                global.__zoteroGeminiShortcutBridgeInstalled = true;
                global.__zoteroGeminiShortcutConfig = JSON.parse(decodeURIComponent(escape(atob("${shortcutConfigB64}"))));

                addMessageListener("${BROWSER_BRIDGE_CONFIG_MESSAGE}", (message) => {
                    global.__zoteroGeminiShortcutConfig = message.data || {};
                });

                const normalizeKey = (key) => {
                    if (!key) {
                        return "";
                    }
                    if (key.length === 1) {
                        return key.toUpperCase();
                    }
                    if (/^f\\d+$/i.test(key)) {
                        return key.toUpperCase();
                    }
                    if (key === "Tab" || key === "PageUp" || key === "PageDown") {
                        return key;
                    }
                    return key[0].toUpperCase() + key.slice(1);
                };

                const isAccelPressed = (event) => {
                    const isMac = /Mac/i.test(global.navigator?.platform || "");
                    return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
                };

                const matchesShortcut = (event, shortcut) => {
                    if (!shortcut || !shortcut.key) {
                        return false;
                    }

                    const modifiers = new Set(Array.isArray(shortcut.modifiers) ? shortcut.modifiers : []);
                    if (normalizeKey(event.key) !== shortcut.key) {
                        return false;
                    }
                    if (isAccelPressed(event) !== modifiers.has("accel")) {
                        return false;
                    }
                    if (event.shiftKey !== modifiers.has("shift")) {
                        return false;
                    }
                    if (event.altKey !== modifiers.has("alt")) {
                        return false;
                    }

                    return true;
                };

                const handleKeydown = (event) => {
                    const shortcuts = global.__zoteroGeminiShortcutConfig || {};
                    let action = "";
                    if (matchesShortcut(event, shortcuts["toggle-sidebar"])) {
                        action = "toggle";
                    } else if (matchesShortcut(event, shortcuts["attach-pdf"])) {
                        action = "attach-pdf";
                    } else if (matchesShortcut(event, shortcuts["cycle-provider"])) {
                        action = "cycle-provider";
                    }

                    if (!action) {
                        return;
                    }

                    event.preventDefault();
                    event.stopPropagation();
                    if (typeof event.stopImmediatePropagation === "function") {
                        event.stopImmediatePropagation();
                    }

                    sendAsyncMessage("${BROWSER_BRIDGE_MESSAGE}", {
                        action
                    });
                };

                let lastContextMenuAt = 0;
                const dispatchContextMenu = (event) => {
                    const now = Date.now();
                    if (now - lastContextMenuAt < 250) {
                        return;
                    }
                    lastContextMenuAt = now;

                    event.preventDefault();
                    event.stopPropagation();
                    if (typeof event.stopImmediatePropagation === "function") {
                        event.stopImmediatePropagation();
                    }

                    sendAsyncMessage("${BROWSER_BRIDGE_MESSAGE}", {
                        action: "open-context-menu",
                        clientX: event.clientX,
                        clientY: event.clientY
                    });
                };

                const handleMouseDown = (event) => {
                    if (event.button !== 2) {
                        return;
                    }
                    dispatchContextMenu(event);
                };

                const handleContextMenu = (event) => {
                    dispatchContextMenu(event);
                };

                addEventListener("keydown", handleKeydown, true);
                addEventListener("mousedown", handleMouseDown, true);
                addEventListener("contextmenu", handleContextMenu, true);
            })(this);
        `;

        return "data:text/javascript," + encodeURIComponent(script);
    }
}

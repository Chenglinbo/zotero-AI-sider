import { SidebarView } from "./modules/sidebar";

type MenuConfig = {
    label: string;
    prompt: string;
};

const PLUGIN_ID = "zotero-gemini@cheng";
const PREF_DEFAULTS_SCRIPT = "chrome://zoterogemini/content/menu-config-defaults.js";
const MENU_CONFIG_FALLBACK: MenuConfig[] = [
    { label: "Gemini 解释含义", prompt: "请解释以下段落的含义：" },
    { label: "Gemini 进行总结", prompt: "请总结以下段落：" },
];
const loadedMenuConfig = loadMenuConfigSettings();
const PREF_KEY_MENU_CONFIG = loadedMenuConfig.prefKey;
const DEFAULT_MENU_CONFIG = loadedMenuConfig.defaults;

let sidebarViews: Map<Window, SidebarView> = new Map();
let readerListenersRegistered = false;

function cloneMenuConfigs(configs: MenuConfig[]) {
    return configs.map((config) => ({ ...config }));
}

function normalizeMenuConfigs(value: unknown) {
    if (!Array.isArray(value)) return [] as MenuConfig[];

    return value
        .map((item) => {
            if (!item || typeof item !== "object") return null;
            const label = typeof (item as any).label === "string" ? (item as any).label.trim() : "";
            const prompt = typeof (item as any).prompt === "string" ? (item as any).prompt.trim() : "";
            if (!label || !prompt) return null;
            return { label, prompt };
        })
        .filter((item): item is MenuConfig => Boolean(item));
}

function loadMenuConfigSettings() {
    const scope: any = {};
    let prefKey = "extensions.zotero-gemini.menu-config";
    let defaults = cloneMenuConfigs(MENU_CONFIG_FALLBACK);

    try {
        Services.scriptloader.loadSubScript(PREF_DEFAULTS_SCRIPT, scope);
        if (typeof scope.ZoteroGeminiMenuConfigPrefKey === "string" && scope.ZoteroGeminiMenuConfigPrefKey.trim()) {
            prefKey = scope.ZoteroGeminiMenuConfigPrefKey.trim();
        }
        const normalizedDefaults = normalizeMenuConfigs(scope.ZoteroGeminiMenuConfigDefaults);
        if (normalizedDefaults.length) {
            defaults = normalizedDefaults;
        }
    } catch (error) {
        Zotero.debug("[Gemini] Failed to load menu config defaults: " + error);
    }

    return { prefKey, defaults };
}

function getMenuConfigs() {
    try {
        const prefValue = Zotero.Prefs.get(PREF_KEY_MENU_CONFIG);
        if (typeof prefValue === "string" && prefValue.trim()) {
            const normalized = normalizeMenuConfigs(JSON.parse(prefValue));
            if (normalized.length) {
                return normalized;
            }
        }
    } catch (error) {
        Zotero.debug("[Gemini] Error reading menu config pref: " + error);
    }

    return cloneMenuConfigs(DEFAULT_MENU_CONFIG);
}

function buildPrompt(prefix: string, text: string) {
    const trimmedPrefix = prefix.trim();
    const suffix = /[：:]$/.test(trimmedPrefix) ? "" : "：";
    return `${trimmedPrefix}${suffix}\n\n"${text}"`;
}

function getTargetWindow(reader: any, doc?: Document) {
    const readerWindow = reader?._window || reader?._iframeWindow?.top;
    if (readerWindow && sidebarViews.has(readerWindow)) {
        return readerWindow as Window;
    }

    const docWindow = doc?.defaultView?.top;
    if (docWindow && sidebarViews.has(docWindow as Window)) {
        return docWindow as Window;
    }

    const focusedWindow = Zotero.getMainWindows().find((candidate) => candidate.document.hasFocus?.());
    if (focusedWindow && sidebarViews.has(focusedWindow as Window)) {
        return focusedWindow as Window;
    }

    return null;
}

async function openPromptForWindow(targetWindow: Window | null, prompt: string) {
    if (!targetWindow) return;
    const sidebar = sidebarViews.get(targetWindow);
    if (!sidebar) return;

    sidebar.toggle(true);
    await sidebar.injectPrompt(prompt);
}

function extractSelectionText(eventType: string, event: any) {
    const { reader, doc, params } = event;

    try {
        if (reader && typeof reader.getSelection === "function") {
            const selection = reader.getSelection()?.toString()?.trim();
            if (selection) return selection;
        }

        if (eventType === "renderTextSelectionPopup") {
            const popupText = params?.annotation?.text?.toString()?.trim();
            if (popupText) return popupText;
        }

        const iframeSelection = reader?._iframeWindow?.getSelection?.()?.toString?.()?.trim?.();
        if (iframeSelection) return iframeSelection;

        const docSelection = doc?.getSelection?.()?.toString?.()?.trim?.();
        if (docSelection) return docSelection;
    } catch (error) {
        Zotero.debug("[Gemini] Error getting selection text: " + error);
    }

    return "";
}

function attachViewMenuItem(win: _ZoteroTypes.MainWindow, sidebar: SidebarView) {
    const doc = win.document;
    const viewMenuPopup = doc.getElementById("menu_viewPopup");
    if (!viewMenuPopup || doc.getElementById("zotero-gemini-view-menu-item")) {
        return;
    }

    const menuItem = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "menuitem") as any;
    menuItem.id = "zotero-gemini-view-menu-item";
    menuItem.setAttribute("label", "打开 Gemini 侧边栏");
    menuItem.addEventListener("command", () => sidebar.toggle(), true);
    viewMenuPopup.appendChild(menuItem);
}

function attachShortcuts(win: _ZoteroTypes.MainWindow, sidebar: SidebarView) {
    const shortcutHandler = (event: KeyboardEvent) => {
        const key = event.key.toLowerCase();
        if (event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey && key === "b") {
            event.preventDefault();
            event.stopPropagation();
            sidebar.toggle();
            return;
        }

        if (event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey && key === "n") {
            event.preventDefault();
            event.stopPropagation();
            sidebar.toggle(true);
            void sidebar.attachActivePDF();
        }
    };

    (win as any).__zoteroGeminiKeyHandler = shortcutHandler;
    win.addEventListener("keydown", shortcutHandler, true);
}

function cleanupWindow(win: Window) {
    win.document.getElementById("zotero-gemini-view-menu-item")?.remove();
    const handler = (win as any).__zoteroGeminiKeyHandler;
    if (handler) {
        win.removeEventListener("keydown", handler, true);
        delete (win as any).__zoteroGeminiKeyHandler;
    }
}

function registerReaderListeners() {
    if (readerListenersRegistered) return;

    const readerExists = typeof Zotero.Reader !== "undefined";
    const hasRegister = readerExists && typeof Zotero.Reader.registerEventListener === "function";
    if (!hasRegister) return;

    const handleReaderEvent = async (eventType: string, event: any) => {
        const text = extractSelectionText(eventType, event);
        if (!text) return;

        const targetWindow = getTargetWindow(event.reader, event.doc);
        if (!targetWindow) return;

        if (eventType === "renderTextSelectionPopup") {
            const container = event.doc.createElement("div");
            container.style.display = "flex";
            container.style.flexDirection = "column";
            container.style.gap = "4px";
            container.style.marginTop = "4px";

            const menuConfigs = getMenuConfigs();
            menuConfigs.forEach((config) => {
                const button = event.doc.createElement("button");
                button.textContent = config.label;
                button.style.cssText = "padding:4px 8px;border:1px solid #ccc;border-radius:4px;cursor:pointer;font-size:12px;background:transparent;";
                button.addEventListener("click", (clickEvent) => {
                    clickEvent.preventDefault();
                    clickEvent.stopPropagation();
                    void openPromptForWindow(targetWindow, buildPrompt(config.prompt, text));
                }, true);
                container.appendChild(button);
            });

            event.append(container);
            return;
        }

        getMenuConfigs().forEach((config) => {
            event.append({
                label: config.label,
                onCommand: () => {
                    void openPromptForWindow(targetWindow, buildPrompt(config.prompt, text));
                },
            });
        });
    };

    ["renderTextSelectionPopup", "createSelectorContextMenu", "createAnnotationContextMenu"].forEach((eventType) => {
        Zotero.Reader.registerEventListener(eventType as any, (event: any) => {
            void handleReaderEvent(eventType, event);
        }, PLUGIN_ID);
    });

    readerListenersRegistered = true;
}

async function onStartup() {
    await Zotero.uiReadyPromise;

    try {
        if (typeof Zotero.PreferencePanes !== "undefined") {
            await Zotero.PreferencePanes.register({
                pluginID: PLUGIN_ID,
                src: "chrome://zoterogemini/content/preferences.xhtml",
                scripts: [
                    "chrome://zoterogemini/content/menu-config-defaults.js",
                    "chrome://zoterogemini/content/preferences.js",
                ],
                label: "Zotero Gemini",
                image: "chrome://zoterogemini/content/icons/favicon@0.5x.png",
            });
        }

        for (const win of Zotero.getMainWindows()) {
            await initializeWindow(win);
        }

        try {
            (Zotero as any).ZoteroGemini.data.ztoolkit.UI.registerWindowLoadListener(async (win: any) => {
                await initializeWindow(win);
            });
        } catch (error) {
            Zotero.debug("[Gemini] Window load listener unavailable: " + error);
        }

        registerReaderListeners();
    } catch (error) {
        Zotero.debug("[Gemini] Error in onStartup: " + error);
    }
}

async function initializeWindow(win: _ZoteroTypes.MainWindow) {
    if (sidebarViews.has(win)) return;

    if (win.document.readyState !== "complete" && win.document.readyState !== "interactive") {
        await new Promise<void>((resolve) => {
            win.addEventListener("load", () => resolve(), { once: true });
        });
    }

    try {
        const sidebar = new SidebarView(win);
        await sidebar.init();
        sidebarViews.set(win, sidebar);
        attachViewMenuItem(win, sidebar);
        attachShortcuts(win, sidebar);
    } catch (error) {
        Zotero.debug("[Gemini] Error initializing window: " + error);
    }
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow) {
    await initializeWindow(win);
}

async function onMainWindowUnload(win: Window) {
    sidebarViews.get(win)?.remove();
    sidebarViews.delete(win);
    cleanupWindow(win);
}

function onShutdown() {
    sidebarViews.forEach((view, win) => {
        view.remove();
        cleanupWindow(win);
    });
    sidebarViews.clear();

    try {
        (Zotero as any).ZoteroGemini.data.ztoolkit.unregisterAll();
    } catch (error) {
        Zotero.debug("[Gemini] ztoolkit cleanup skipped: " + error);
    }
}

export default {
    onStartup,
    onMainWindowLoad,
    onMainWindowUnload,
    onShutdown,
};

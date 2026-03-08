const NS_XUL = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";

export class SidebarView {
    private win: _ZoteroTypes.MainWindow;
    private containerId = "zotero-gemini-sidebar-container";
    private overlapGuardHeight = 8;

    constructor(win: _ZoteroTypes.MainWindow) {
        this.win = win;
    }

    public async init() {
        this.render();
    }

    private render() {
        const doc = this.win.document;
        if (doc.getElementById(this.containerId)) return;

        const mainSection = doc.getElementById("zotero-window-stack") || doc.documentElement;
        if (!mainSection) {
            Zotero.debug("[Gemini] Sidebar mount target not found.");
            return;
        }

        const container = doc.createElementNS(NS_XUL, "vbox") as any;
        container.id = this.containerId;
        container.style.cssText = `
            position: fixed;
            top: 0;
            right: 0;
            bottom: 0;
            width: 400px;
            height: 100%;
            z-index: 2147483647;
            background-color: var(--zotero-item-pane-background, #fff);
            border-left: 1px solid #999;
            box-shadow: -4px 0 15px rgba(0,0,0,0.2);
            display: flex;
            flex-direction: column;
            min-height: 0;
            overflow: hidden;
            pointer-events: auto;
            -moz-window-dragging: no-drag;
        `;

        const browser = doc.createElementNS(NS_XUL, "browser") as any;
        browser.setAttribute("type", "content");
        browser.setAttribute("remote", "true");
        browser.setAttribute("flex", "1");
        browser.setAttribute("src", "https://gemini.google.com");
        browser.style.cssText = "flex: 1; min-height: 0; border: none; background: #fff; pointer-events: auto; -moz-window-dragging: no-drag;";
        container.appendChild(browser);

        const overlapGuard = doc.createElementNS(NS_XUL, "vbox") as any;
        overlapGuard.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: ${this.overlapGuardHeight}px;
            background: transparent;
            pointer-events: auto;
            -moz-window-dragging: no-drag;
            z-index: 2;
        `;
        container.appendChild(overlapGuard);

        const collapseHandle = doc.createElementNS(NS_XUL, "button") as any;
        collapseHandle.setAttribute("label", ">");
        collapseHandle.style.cssText = `
            position: absolute;
            left: -22px;
            top: 50%;
            width: 22px;
            height: 60px;
            min-width: 22px;
            margin: 0;
            padding: 0;
            background: var(--zotero-toolbar-background, #e0e0e0);
            border: 1px solid #ccc;
            border-right: none;
            border-radius: 6px 0 0 6px;
            cursor: pointer;
            z-index: 1001;
        `;
        collapseHandle.addEventListener("command", () => this.toggle(), true);
        container.appendChild(collapseHandle);

        mainSection.appendChild(container);
        container.style.display = "none";
    }

    public toggle(forceShow = false) {
        const container = this.win.document.getElementById(this.containerId) as HTMLElement | null;
        if (!container) return;

        if (forceShow || container.style.display === "none") {
            container.style.display = "flex";
        } else {
            container.style.display = "none";
        }
    }

    public async injectPrompt(text: string) {
        this.toggle(true);
        const browser = this.getBrowser();
        if (!browser) return;

        browser.focus();
        const ok = this.dispatchFrameScript(this.buildTextInjectionScript(text));
        if (!ok) {
            Zotero.debug("[Gemini] Failed to dispatch text injection script.");
        }
    }

    public async attachActivePDF() {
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

            this.toggle(true);
            const browser = this.getBrowser();
            if (!browser) {
                return;
            }

            browser.focus();
            await this.injectPrompt("Please analyze this PDF file.");
            await this.pastePdfAttachment(path);
        } catch (error) {
            Zotero.debug("[Gemini] Attach PDF failed: " + error);
        }
    }

    public remove() {
        this.win.document.getElementById(this.containerId)?.remove();
    }

    private getBrowser() {
        const container = this.win.document.getElementById(this.containerId);
        return container?.querySelector("browser") as any;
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

    private dispatchFrameScript(script: string) {
        try {
            const browser = this.getBrowser();
            const mm = browser?.messageManager || browser?.frameLoader?.messageManager;
            if (!mm) return false;

            const dataUri = "data:text/javascript," + encodeURIComponent(script);
            mm.loadFrameScript(dataUri, false);
            return true;
        } catch (error) {
            Zotero.debug("[Gemini] Frame script dispatch error: " + error);
            return false;
        }
    }
    private async pastePdfAttachment(path: string) {
        const browser = this.getBrowser();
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
        const Cc = this.win.Components.classes;
        const Ci = this.win.Components.interfaces;
        const clip = Cc["@mozilla.org/widget/clipboard;1"].getService(Ci.nsIClipboard);
        return { Cc, Ci, clip };
    }

    private delay(ms: number) {
        return new Promise<void>((resolve) => this.win.setTimeout(resolve, ms));
    }

    private buildTextInjectionScript(text: string) {
        const requestId = Date.now();
        const textB64 = this.encodeForFrameScript(text);

        return `
            (function(global) {
                const requestId = ${requestId};
                if (global.__zoteroGeminiLastTextRequest && global.__zoteroGeminiLastTextRequest >= requestId) {
                    return;
                }
                global.__zoteroGeminiLastTextRequest = requestId;

                const decodeText = (b64) => decodeURIComponent(escape(atob(b64)));
                const targetText = decodeText("${textB64}");
                const selectors = [
                    'rich-textarea p',
                    '.ql-editor p',
                    '.ql-editor',
                    'rich-textarea',
                    '[contenteditable="true"]',
                    'textarea',
                    'input[type="text"]'
                ];

                const getDocument = () => {
                    if (typeof content !== 'undefined' && content.document) {
                        return content.document;
                    }
                    return typeof document !== 'undefined' ? document : null;
                };

                const dispatchInputEvents = (element) => {
                    ['input', 'change', 'blur'].forEach((name) => {
                        element.dispatchEvent(new Event(name, { bubbles: true }));
                    });
                };

                const setPlainValue = (element, value) => {
                    if ('value' in element) {
                        element.focus();
                        element.value = value;
                        dispatchInputEvents(element);
                        return true;
                    }
                    return false;
                };

                const setRichValue = (doc, element, value) => {
                    element.focus();
                    try {
                        if (typeof doc.execCommand === 'function') {
                            doc.execCommand('selectAll', false, null);
                            if (doc.execCommand('insertText', false, value)) {
                                dispatchInputEvents(element);
                                return true;
                            }
                        }
                    } catch (error) {
                    }

                    if (element.isContentEditable) {
                        element.textContent = value;
                        dispatchInputEvents(element);
                        return true;
                    }
                    return false;
                };

                const tryInject = () => {
                    const doc = getDocument();
                    if (!doc) return false;

                    const element = doc.querySelector(selectors.join(','));
                    if (!element) return false;
                    return setPlainValue(element, targetText) || setRichValue(doc, element, targetText);
                };

                if (tryInject()) {
                    return;
                }

                let attempts = 0;
                const timer = setInterval(() => {
                    attempts += 1;
                    if (tryInject() || attempts >= 30) {
                        clearInterval(timer);
                    }
                }, 250);
            })(this);
        `;
    }


}

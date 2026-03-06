const NS_HTML = "http://www.w3.org/1999/xhtml";
const NS_XUL = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";

export class SidebarView {
    private win: _ZoteroTypes.MainWindow;
    private containerId = "zotero-gemini-sidebar-container";
    private lastAttachTime: number = 0; // v1.0.2 引入：用于防止重复触发
    private splitterId = "zotero-gemini-sidebar-splitter";

    constructor(win: _ZoteroTypes.MainWindow) {
        this.win = win;
    }

    public async init() {
        this.render();
    }

    private render() {
        const doc = this.win.document;
        if (doc.getElementById(this.containerId)) return;

        // 【回退布局】：重新挂载到 window-stack 并使用 fixed 定位，这是目前唯一能确保侧边栏出现的方案
        const mainSection = doc.getElementById("zotero-window-stack") || doc.documentElement;

        if (!mainSection) {
            Zotero.debug("[Gemini] Error: main container is completely missing.");
            return;
        }

        Zotero.debug("[Gemini] Found container: " + mainSection.tagName + "#" + mainSection.id);

        // --- 核心重构：使用 XUL:vbox 替代 HTML:div ---
        // XUL 容器在 Zotero 8 的窗口堆栈中拥有比 HTML div 更稳定的点击透传权
        const container = doc.createElementNS(NS_XUL, "vbox") as any;
        container.id = this.containerId;

        // 样式适配：保持悬浮 Drawer 效果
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
            pointer-events: auto;
        `;

        // 1. 头部按钮区域 (恢复按钮并使用 XUL 元组件)
        const header = doc.createElementNS(NS_XUL, "hbox") as any;
        header.style.cssText = "padding: 8px; border-bottom: 1px solid #ccc; background: var(--zotero-toolbar-background, #f0f0f0); align: center; pack: center;";

        const attachBtn = doc.createElementNS(NS_XUL, "button") as any;
        attachBtn.setAttribute("label", "📎 发送当前 PDF 给 Gemini");
        attachBtn.style.cssText = "padding: 5px 10px; cursor: pointer; font-weight: bold;";

        const doAttach = async (e: Event) => {
            e.preventDefault();
            e.stopPropagation();

            // v1.0.2 防抖锁：如果两次触发间隔小于 1 秒，直接忽略
            const now = Date.now();
            if (now - this.lastAttachTime < 1000) return;
            this.lastAttachTime = now;

            if (attachBtn.disabled) return;
            try {
                attachBtn.disabled = true;
                attachBtn.setAttribute("label", "⌛ 处理中...");
                await this.attachActivePDF();
            } finally {
                attachBtn.disabled = false;
                attachBtn.setAttribute("label", "📎 发送当前 PDF 给 Gemini");
            }
        };

        // 在 XUL 环境下使用最高优先级的 mousedown 拦截
        attachBtn.addEventListener("mousedown", (e: any) => { if (e.button === 0) doAttach(e); }, true);
        attachBtn.addEventListener("command", (e: any) => doAttach(e), true);

        header.appendChild(attachBtn);
        container.appendChild(header);

        // 2. 浏览器区域
        const browser = doc.createElementNS(NS_XUL, "browser") as any;
        browser.setAttribute("type", "content");
        browser.setAttribute("remote", "true");
        browser.setAttribute("flex", "1");
        browser.setAttribute("src", "https://gemini.google.com");
        browser.style.cssText = "flex: 1; border: none; background: #fff;";

        container.appendChild(browser);

        // 3. 视觉折叠按钮 (XUL 按钮更难被拦截)
        const collapseHandle = doc.createElementNS(NS_XUL, "button") as any;
        collapseHandle.setAttribute("label", "▶");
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

        // 挂载
        mainSection.appendChild(container);
        container.style.display = 'none';

        // --- 核心：跨进程安全通信初始化 ---
        // Zotero 8 (Firefox 115) 适配：不再预先注入永久监听器以防堆积导致内容重复。
        // 通信将由 injectPrompt 启动时动态处理。
        Zotero.debug("[Gemini] Sidebar successfully mounted.");
    }

    public toggle(forceShow: boolean = false) {
        const doc = this.win.document;
        const container = doc.getElementById(this.containerId) as HTMLElement;
        if (!container) return;

        if (forceShow || container.style.display === "none") {
            container.style.display = "flex";
        } else {
            container.style.display = "none";
        }
    }

    public async injectPrompt(text: string) {
        const doc = this.win.document;
        const container = doc.getElementById(this.containerId);
        if (!container) return;

        const browser = container.querySelector('browser') as any;
        if (!browser) return;

        // 1. 物理环境同步：强力显示侧边栏并聚焦
        this.toggle(true);
        browser.focus();

        // 2. 构造“原子单次执行”脚本。
        // 【关键修复】：为了防止中文乱码，使用 Base64 传输文本
        const requestId = Date.now();

        // 将中文转为 Base64 (Firefox 环境兼容写法)
        const utf8Text = unescape(encodeURIComponent(text));
        const base64Text = btoa(utf8Text);

        const atomicScript = `
            (function(global) {
                const reqId = ${requestId};
                const b64 = "${base64Text}";
                
                // Base64 解码回中文 (应对 Data URI 编码限制)
                const textValue = decodeURIComponent(escape(atob(b64)));
                
                // 幂等性校验：如果当前实例已处理过更高或相同的 ID，退出
                if (global.__zoteroLastInjectId && global.__zoteroLastInjectId >= reqId) return;
                global.__zoteroLastInjectId = reqId;

                let attempts = 0;
                const maxAttempts = 20;

                const tryDo = () => {
                    const d = (typeof content !== 'undefined' && content.document) ? content.document : document;
                    if (!d) return false;
                    const el = d.querySelector('rich-textarea p, .ql-editor p, .ql-editor, rich-textarea, [contenteditable="true"], textarea, input[type="text"]');
                    if (el) {
                        el.focus();
                        d.execCommand('selectAll', false, null);
                        d.execCommand('insertText', false, textValue);
                        ['input', 'change', 'blur'].forEach(name => el.dispatchEvent(new Event(name, { bubbles: true })));
                        return true;
                    }
                    return false;
                };

                if (!tryDo()) {
                    const timer = setInterval(() => {
                        attempts++;
                        if (tryDo() || attempts >= maxAttempts) clearInterval(timer);
                    }, 200);
                }
            })(this);
        `;
        const dataUri = "data:text/javascript," + encodeURIComponent(atomicScript);

        try {
            const mm = browser.messageManager || (browser.frameLoader && browser.frameLoader.messageManager);
            if (mm) {
                mm.loadFrameScript(dataUri, false);
                Zotero.debug("[Gemini] Atomic script (base64) dispatched: " + requestId);
            }
        } catch (e) {
            Zotero.debug("[Gemini] Injection error: " + e);
        }
    }

    public async attachActivePDF() {
        try {
            // 1. 获取当前活跃的阅读器
            // @ts-ignore
            let reader = Zotero.Reader.activeReader;
            if (!reader) {
                const tabID = this.win.Zotero_Tabs?.selectedID;
                if (tabID) {
                    // @ts-ignore
                    reader = Zotero.Reader.getByTabID(tabID);
                }
            }

            if (!reader) {
                // @ts-ignore
                const allReaders = Zotero.Reader._readers || [];
                // @ts-ignore
                reader = allReaders.find(r => r._window === this.win || r._iframeWindow?.top === this.win);
            }

            if (!reader) {
                const winObj = (this.win.document.defaultView || window) as any;
                winObj.alert("请先打开并选中一个 PDF 标签页");
                return;
            }

            // 2. 获取附件路径
            const itemID = reader.itemID || reader.item?.id;
            if (!itemID) return;
            const item = Zotero.Items.get(itemID);
            const path = await item.getFilePathAsync();
            if (!path) return;

            // 3. 构建剪贴板复合数据
            // @ts-ignore
            const Cc = this.win.Components.classes;
            // @ts-ignore
            const Ci = this.win.Components.interfaces;

            // A. 文件对象
            const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
            file.initWithPath(path);

            // B. 文本文案
            const promptText = "请分析这个 PDF 文件：";
            const supportString = Cc["@mozilla.org/supports-string;1"].createInstance(Ci.nsISupportsString);
            supportString.data = promptText;

            // C. 传输事务 (一次性写入多种格式)
            const trans = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
            if (trans.init) trans.init(null);

            // 写入文件风味
            trans.addDataFlavor("application/x-moz-file");
            trans.setTransferData("application/x-moz-file", file);

            // 写入文本风味
            trans.addDataFlavor("text/unicode");
            trans.setTransferData("text/unicode", supportString);

            // 执行写入
            const clip = Cc["@mozilla.org/widget/clipboard;1"].getService(Ci.nsIClipboard);
            clip.setData(trans, null, Ci.nsIClipboard.kGlobalClipboard);

            // 4. 强行聚焦并模拟粘贴
            const doc = this.win.document;
            const container = doc.getElementById(this.containerId);
            const browser = container?.querySelector("browser") as any;
            if (browser) {
                browser.focus();
                const winObj = (doc.defaultView || window) as Window;
                winObj.setTimeout(() => {
                    const dispatcher = (doc as any).commandDispatcher;
                    if (dispatcher) {
                        dispatcher.getControllerForCommand("cmd_paste")?.doCommand("cmd_paste");
                        Zotero.debug("[Gemini] Attached PDF and triggered Paste.");
                    }
                }, 200);
            }
        } catch (e) {
            Zotero.debug("[Gemini] Attach PDF failed: " + e);
        }
    }

    public remove() {
        const doc = this.win.document;
        doc.getElementById(this.containerId)?.remove();
    }
}


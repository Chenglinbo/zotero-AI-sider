import { SidebarView } from "./modules/sidebar";

let sidebarViews: Map<Window, SidebarView> = new Map();

async function onStartup() {
    Zotero.debug("[Gemini] hooks.ts: onStartup triggered.");
    // @ts-ignore
    Services.prompt.alert(null, "Gemini Debug", "插件 Startup 开始执行");
    await Zotero.uiReadyPromise;

    try {
        // 核心修复点：遍历现存主窗口并初始化
        const wins = Zotero.getMainWindows();
        for (const win of wins) {
            await initializeWindow(win);
        }

        try {
            // 注册监听器，捕获未来新打开的窗口 (旧版 ztoolkit 可能不支持 UI 对象，加上 try-catch 保护整个主流程)
            (Zotero as any).ZoteroGemini.data.ztoolkit.UI.registerWindowLoadListener(async (win: any) => {
                await initializeWindow(win);
            });
        } catch (e) {
            Zotero.debug("[Gemini] Notice: ztoolkit.UI.registerWindowLoadListener unavailable: " + e);
        }

        // ===== DEBUG：注册 PDF 划词面板功能 =====
        // @ts-ignore
        const readerExists = typeof Zotero.Reader !== "undefined";
        // @ts-ignore
        const hasRegister = readerExists && typeof Zotero.Reader.registerEventListener === "function";

        // @ts-ignore
        Services.prompt.alert(null, "Gemini Debug", `Reader架构检测: Reader对象=${readerExists}, registerEventListener=${hasRegister}`);

        if (hasRegister) {
            // 同时注册多个事件来测试哪个会被触发
            const eventTypes = [
                "renderTextSelectionPopup",
                "createSelectorContextMenu",
                "createAnnotationContextMenu",
            ];

            for (const eventType of eventTypes) {
                try {
                    Zotero.Reader.registerEventListener(eventType as any, (event: any) => {
                        // @ts-ignore
                        // Services.prompt.alert(null, "Gemini Debug", `事件 "${eventType}" 被触发了！`);

                        const { reader, doc, params, append } = event;

                        let text = "";
                        try {
                            // Zotero 8 核心适配：优先使用阅读器原有的 getSelection
                            if (reader && typeof reader.getSelection === 'function') {
                                text = reader.getSelection()?.toString() || "";
                            }

                            // 降级方案 1：针对 renderTextSelectionPopup 事件中的参数
                            if (!text && eventType === "renderTextSelectionPopup") {
                                text = params?.annotation?.text || "";
                            }

                            // 降级方案 2：如果是旧版 Zotero 或其他情况
                            if (!text) {
                                // @ts-ignore
                                text = reader?._iframeWindow?.getSelection()?.toString() || "";
                            }

                            if (!text) {
                                text = doc?.getSelection()?.toString() || "";
                            }
                        } catch (e) {
                            Zotero.debug("[Gemini] Error getting text: " + e);
                        }

                        if (!text || text.trim() === "") return;

                        if (eventType === "renderTextSelectionPopup") {
                            // renderTextSelectionPopup 使用 DOM 注入方式
                            const container = doc.createElement("div");
                            container.style.display = "flex";
                            container.style.flexDirection = "column";
                            container.style.gap = "4px";
                            container.style.marginTop = "4px";

                            const makeBtn = (label: string, promptPrefix: string) => {
                                const btn = doc.createElement("button");
                                btn.textContent = label;
                                btn.style.cssText = "padding:4px 8px;border:1px solid #ccc;border-radius:4px;cursor:pointer;font-size:12px;background:transparent;";

                                // 【终极破解】：PDF.js 取消选区通常在 mousedown 或 pointerdown 阶段执行并截断事件
                                // 或者在 mouseup 发生前就把整个选区 DOM 抹除了。
                                // 必须使用 addEventListener 的 capture 阶段抢在阅读器之前执行
                                const clickHandler = (e: MouseEvent | PointerEvent) => {
                                    e.preventDefault();
                                    e.stopPropagation();

                                    const prompt = `${promptPrefix}：\n\n"${text}"`;
                                    sidebarViews.forEach(sidebar => {
                                        sidebar.toggle(true);
                                        sidebar.injectPrompt(prompt);
                                    });
                                };

                                // 暴力拦截所有潜在阻断阶段
                                btn.addEventListener("pointerdown", clickHandler, true);
                                btn.addEventListener("mousedown", clickHandler, true);
                                btn.addEventListener("pointerup", clickHandler, true);
                                btn.addEventListener("mouseup", clickHandler, true);
                                btn.addEventListener("click", clickHandler, true);

                                return btn;
                            };

                            container.appendChild(makeBtn("Gemini 解释含义", "请解释含义以下段落"));
                            container.appendChild(makeBtn("Gemini 进行总结", "请进行总结以下段落"));
                            append(container);
                        } else {
                            // createSelectorContextMenu / createAnnotationContextMenu 使用对象注入
                            append({
                                // @ts-ignore
                                label: "Gemini 解释含义",
                                onCommand: () => {
                                    const prompt = `请解释含义以下段落：\n\n"${text}"`;
                                    sidebarViews.forEach(sidebar => {
                                        sidebar.toggle(true);
                                        sidebar.injectPrompt(prompt);
                                    });
                                }
                            });
                            append({
                                // @ts-ignore
                                label: "Gemini 进行总结",
                                onCommand: () => {
                                    const prompt = `请进行总结以下段落：\n\n"${text}"`;
                                    sidebarViews.forEach(sidebar => {
                                        sidebar.toggle(true);
                                        sidebar.injectPrompt(prompt);
                                    });
                                }
                            });
                        }
                    }, "zotero-gemini@cheng");
                    // @ts-ignore
                    // Services.prompt.alert(null, "Gemini Debug", `事件 "${eventType}" 注册成功！`);
                } catch (e) {
                    // @ts-ignore
                    // Services.prompt.alert(null, "Gemini Debug", `事件 "${eventType}" 注册失败: ${e}`);
                }
            }
        }
    } catch (e) {
        Zotero.debug("[Gemini] hooks.ts: Error in onStartup: " + e);
    }
}

// 将核心初始化逻辑提取为独立函数
async function initializeWindow(win: _ZoteroTypes.MainWindow) {
    if (sidebarViews.has(win)) return;

    Zotero.debug("[Gemini] hooks.ts: initializeWindow triggered.");

    // 等待 DOM 加载完毕，防止直接挂载失败
    if (win.document.readyState !== "complete" && win.document.readyState !== "interactive") {
        await new Promise<void>((resolve) => {
            win.addEventListener("load", () => resolve(), { once: true });
        });
    }

    try {
        const sidebar = new SidebarView(win);
        await sidebar.init();
        sidebarViews.set(win, sidebar);
        Zotero.debug("[Gemini] hooks.ts: Sidebar initialized for window.");

        // ---------- 1. 挂载菜单项 ----------
        try {
            const doc = win.document;
            const viewMenuPopup = doc.getElementById('menu_viewPopup');

            if (viewMenuPopup) {
                // 原生 DOM 注入方式，绝对不会出现无内容的情况
                const menuItem = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "menuitem") as any;
                menuItem.setAttribute("id", "zotero-gemini-view-menu-item");
                menuItem.setAttribute("label", "打开 Gemini 侧边栏");
                menuItem.addEventListener("command", () => {
                    Zotero.debug("[Gemini] Menu: Item clicked via DOM injection.");
                    sidebar.toggle();
                });
                viewMenuPopup.appendChild(menuItem);
                Zotero.debug("[Gemini] hooks.ts: Menu item injected via DOM.");
            } else {
                Zotero.debug("[Gemini] hooks.ts: Error - menu_viewPopup not found.");
            }
        } catch (e) {
            Zotero.debug("[Gemini] hooks.ts: Error injecting menu item: " + e);
        }

        // ---------- 2. 绑定快捷键 ----------
        // 完全抛弃 ztoolkit 的快捷键封装，改为最纯粹的原生 DOM keydown 监听
        // Alt+B： (event.altKey && event.key.toLowerCase() === 'b')
        const shortcutHandler = (e: KeyboardEvent) => {
            const lowKey = e.key.toLowerCase();
            // 匹配 Alt+B: Toggle Sidebar
            if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && lowKey === 'b') {
                Zotero.debug("[Gemini] Key Alt+B pressed.");
                e.preventDefault();
                e.stopPropagation();
                sidebar.toggle();
            }
            // 匹配 Alt+N: Attach PDF (NEW)
            if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && lowKey === 'n') {
                Zotero.debug("[Gemini] Key Alt+N pressed.");
                e.preventDefault();
                e.stopPropagation();
                // 强制显示并执行附件发送
                sidebar.toggle(true);
                sidebar.attachActivePDF();
            }
        };

        // 将监听器保存在 window 对象上以便注销时精确移除
        (win as any).__zoteroGeminiKeyHandler = shortcutHandler;
        win.addEventListener("keydown", shortcutHandler, true); // true 表示使用捕获阶段，最高优先级

    } catch (e) {
        Zotero.debug("[Gemini] hooks.ts: Error in initializeWindow: " + e);
    }
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow) {
    // onMainWindowLoad 现在作为备用方案
    await initializeWindow(win);
}

async function onMainWindowUnload(win: Window) {
    Zotero.debug("[Gemini] hooks.ts: onMainWindowUnload.");
    const doc = win.document;
    doc.getElementById("zotero-gemini-view-menu-item")?.remove();
    sidebarViews.get(win)?.remove();
    sidebarViews.delete(win);

    const handler = (win as any).__zoteroGeminiKeyHandler;
    if (handler) {
        win.removeEventListener("keydown", handler, true);
    }
}

function onShutdown() {
    Zotero.debug("[Gemini] hooks.ts: onShutdown.");
    sidebarViews.forEach((view, win) => {
        win.document.getElementById("zotero-gemini-view-menu-item")?.remove();
        view.remove();

        const handler = (win as any).__zoteroGeminiKeyHandler;
        if (handler) {
            win.removeEventListener("keydown", handler, true);
        }
    });

    // 注销所有 ztoolkit 关联
    (Zotero as any).ZoteroGemini.data.ztoolkit.unregisterAll();
}

export default {
    onStartup,
    onMainWindowLoad,
    onMainWindowUnload,
    onShutdown,
};

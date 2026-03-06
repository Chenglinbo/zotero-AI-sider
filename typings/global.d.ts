declare const addon: import("../src/addon").default;
declare const __env__: "development" | "production";

declare namespace _ZoteroTypes {
    interface MainWindow extends Window {
        Zotero: typeof Zotero;
        MozXULElement: any;
    }
}

// 扩展 Zotero 全局类型以包含我们的插件实例
declare const Zotero: typeof import("zotero-types").Zotero & {
    ZoteroGemini: import("../src/addon").default;
};

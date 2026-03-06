import Addon from "./addon";
import { config } from "../package.json";

// @ts-expect-error - Plugin instance is not typed
if (!Zotero[config.addonInstance]) {
    Zotero.debug("[Gemini] index.ts: Initializing Addon...");
    const addon = new Addon();
    // @ts-expect-error - Plugin instance is not typed
    Zotero[config.addonInstance] = addon;
}

// 导出全局变量方便调试和访问
declare global {
    var ZoteroGemini: Addon;
}

// @ts-expect-error
globalThis.ZoteroGemini = Zotero[config.addonInstance];
Zotero.debug("[Gemini] index.ts: Addon loaded into Zotero object.");

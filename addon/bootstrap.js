/**
 * Zotero AI Sider Bootstrap
 */

var chromeHandle;

function install(data, reason) { }

async function startup({ id, version, resourceURI, rootURI }, reason) {
    try {
        var aomStartup = Components.classes[
            "@mozilla.org/addons/addon-manager-startup;1"
        ].getService(Components.interfaces.amIAddonManagerStartup);
        var manifestURI = Services.io.newURI(rootURI + "manifest.json");
        chromeHandle = aomStartup.registerChrome(manifestURI, [
            ["content", "zoterogemini", rootURI + "content/"],
        ]);

        const ctx = {
            rootURI,
            Zotero,
            Services,
            Components,
            _globalThis: null
        };
        ctx._globalThis = ctx;

        Services.scriptloader.loadSubScript(
            `${rootURI}/content/scripts/zoterogemini.js`,
            ctx,
        );

        if (!Zotero.ZoteroGemini) {
            throw new Error("Zotero.ZoteroGemini is missing after script load.");
        }

        await Zotero.ZoteroGemini.hooks.onStartup();
    } catch (e) {
        Services.prompt.alert(null, "Zotero AI Sider Diagnostic", "Error during startup: " + e + "\n" + (e.stack || ""));
        Zotero.debug("[Gemini] Startup Error: " + e);
    }
}

async function onMainWindowLoad({ window }, reason) {
    await Zotero.ZoteroGemini?.hooks.onMainWindowLoad(window);
}

async function onMainWindowUnload({ window }, reason) {
    await Zotero.ZoteroGemini?.hooks.onMainWindowUnload(window);
}

async function shutdown({ id, version, resourceURI, rootURI }, reason) {
    if (reason === APP_SHUTDOWN) {
        return;
    }

    await Zotero.ZoteroGemini?.hooks.onShutdown();

    if (chromeHandle) {
        chromeHandle.destruct();
        chromeHandle = null;
    }
}

async function uninstall(data, reason) { }

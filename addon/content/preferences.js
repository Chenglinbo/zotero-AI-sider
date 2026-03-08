var ZoteroGeminiPreferences = {
    PREF_KEY: typeof ZoteroGeminiMenuConfigPrefKey === "string"
        ? ZoteroGeminiMenuConfigPrefKey
        : "extensions.zotero-gemini.menu-config",
    TEXTAREA_ID: "zotero-gemini-menu-config",
    STATUS_ID: "save-status",
    DEFAULT_CONFIG: Array.isArray(ZoteroGeminiMenuConfigDefaults)
        ? ZoteroGeminiMenuConfigDefaults.map(function (item) {
            return { label: item.label, prompt: item.prompt };
        })
        : [
            { label: "Gemini 解释含义", prompt: "请解释以下段落的含义：" },
            { label: "Gemini 进行总结", prompt: "请总结以下段落：" },
        ],
    hideStatusTimer: null,

    init() {
        const root = document.getElementById("zotero-gemini-pref-pane");
        if (!root || root.dataset.initialized === "true") {
            return;
        }
        root.dataset.initialized = "true";

        const textarea = document.getElementById(this.TEXTAREA_ID);
        if (!textarea) {
            return;
        }

        try {
            const val = Zotero.Prefs.get(this.PREF_KEY);
            textarea.value = typeof val === "string" && val
                ? val
                : JSON.stringify(this.DEFAULT_CONFIG, null, 2);
        } catch (e) {
            Zotero.debug("[Gemini] Pref init error: " + e);
            textarea.value = JSON.stringify(this.DEFAULT_CONFIG, null, 2);
        }
    },

    normalizeConfig(parsed) {
        if (!Array.isArray(parsed)) {
            throw new Error("配置根节点必须是数组");
        }

        const normalized = parsed.map((item, index) => {
            if (!item || typeof item !== "object") {
                throw new Error(`第 ${index + 1} 项必须是对象`);
            }
            const label = typeof item.label === "string" ? item.label.trim() : "";
            const prompt = typeof item.prompt === "string" ? item.prompt.trim() : "";
            if (!label || !prompt) {
                throw new Error(`第 ${index + 1} 项必须包含非空的 label 和 prompt`);
            }
            return { label, prompt };
        });

        if (!normalized.length) {
            throw new Error("至少保留一个菜单项");
        }

        return normalized;
    },

    save() {
        try {
            const textarea = document.getElementById(this.TEXTAREA_ID);
            if (!textarea) {
                return;
            }

            const normalized = this.normalizeConfig(JSON.parse(textarea.value));
            const serialized = JSON.stringify(normalized, null, 2);
            textarea.value = serialized;
            Zotero.Prefs.set(this.PREF_KEY, serialized);
            this.showSavedStatus();
        } catch (e) {
            Services.prompt.alert(null, "Zotero Gemini", "JSON 格式错误，请检查：\n" + e.message);
        }
    },

    resetDefaults() {
        const textarea = document.getElementById(this.TEXTAREA_ID);
        if (!textarea) {
            return;
        }
        textarea.value = JSON.stringify(this.DEFAULT_CONFIG, null, 2);
    },

    showSavedStatus() {
        const status = document.getElementById(this.STATUS_ID);
        if (!status) {
            return;
        }

        status.style.display = "inline";
        if (this.hideStatusTimer) {
            clearTimeout(this.hideStatusTimer);
        }
        this.hideStatusTimer = setTimeout(() => {
            status.style.display = "none";
        }, 2000);
    },
};

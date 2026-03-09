var HTML_NS = "http://www.w3.org/1999/xhtml";

var ZoteroGeminiPreferences = {
    initialized: false,
    initTimer: null,
    initAttempts: 0,
    saveStatusTimer: null,
    maxInitAttempts: 60,

    menuPrefKey: "extensions.zotero-gemini.menu-config",
    pdfPromptPrefKey: "extensions.zotero-gemini.attach-pdf-prompt",
    nounExplainerPrefKey: "extensions.zotero-gemini.noun-explainer-enabled",
    legacyInsertionModePrefKey: "extensions.zotero-gemini.insertion-mode",
    shortcutFields: [
        {
            id: "toggle-sidebar",
            prefKey: "extensions.zotero-gemini.shortcut-toggle-sidebar",
            title: "打开或收起侧边栏",
            description: "在 Zotero 主窗口里控制右侧 AI 侧边栏显示或隐藏。",
            defaultValue: { key: "E", modifiers: ["accel"] },
        },
        {
            id: "attach-pdf",
            prefKey: "extensions.zotero-gemini.shortcut-attach-pdf",
            title: "传输当前 PDF",
            description: "打开侧边栏，并把当前 PDF 连同 PDF 提示词一起发送到当前 AI 网页。",
            defaultValue: { key: "D", modifiers: ["accel"] },
        },
        {
            id: "cycle-provider",
            prefKey: "extensions.zotero-gemini.shortcut-cycle-provider",
            title: "切换 Gemini / ChatGPT",
            description: "这是全局快捷键。按下后会直接切换 Gemini 和 ChatGPT，并优先拦截 Zotero 自己的同键位动作。",
            defaultValue: { key: "Tab", modifiers: [] },
        },
    ],
    shortcutModifierOptions: [
        { value: "accel", label: "Ctrl" },
        { value: "accel,shift", label: "Ctrl + Shift" },
        { value: "alt", label: "Alt" },
        { value: "alt,shift", label: "Alt + Shift" },
        { value: "shift", label: "Shift" },
        { value: "", label: "无修饰键" },
    ],
    shortcutOccupiedMap: {
        "Ctrl + A": "Zotero 默认全选",
        "Ctrl + C": "Zotero 默认复制",
        "Ctrl + F": "Zotero 默认查找",
        "Ctrl + G": "Zotero 默认查找下一个",
        "Ctrl + I": "Zotero 默认导入",
        "Ctrl + Q": "Zotero 默认退出",
        "Ctrl + Tab": "Zotero 默认切换标签页",
        "Ctrl + V": "Zotero 默认粘贴",
        "Ctrl + W": "Zotero 默认关闭标签页",
        "Ctrl + X": "Zotero 默认剪切",
        "Ctrl + Y": "Zotero 默认重做",
        "Ctrl + Z": "Zotero 默认撤销",
        "Ctrl + ;": "Zotero 默认标签菜单",
        "Ctrl + PageUp": "Zotero 默认上一标签页",
        "Ctrl + PageDown": "Zotero 默认下一标签页",
        "Ctrl + Shift + A": "Zotero 默认高级动作",
        "Ctrl + Shift + C": "Zotero 默认高级动作",
        "Ctrl + Shift + F": "Zotero 默认高级动作",
        "Ctrl + Shift + I": "Zotero 默认高级动作",
        "Ctrl + Shift + K": "Zotero 默认高级动作",
        "Ctrl + Shift + L": "Zotero 默认高级动作",
        "Ctrl + Shift + N": "Zotero 默认高级动作",
        "Ctrl + Shift + O": "Zotero 默认高级动作",
        "Ctrl + Shift + R": "Zotero 默认高级动作",
        "Ctrl + Shift + S": "Zotero 默认高级动作",
        "Ctrl + Shift + T": "Zotero 默认高级动作",
        "Ctrl + Shift + Y": "Zotero 默认高级动作",
    },
    legacyMenuFields: [
        {
            labelPref: "extensions.zotero-gemini.selection-label-1",
            promptPref: "extensions.zotero-gemini.selection-prompt-1",
        },
        {
            labelPref: "extensions.zotero-gemini.selection-label-2",
            promptPref: "extensions.zotero-gemini.selection-prompt-2",
        },
    ],
    defaultInsertionMode: "replace",
    defaultMenuConfig: [
        { label: "AI 解释含义", prompt: "解释以下段落的含义：", insertionMode: "replace" },
        { label: "AI 进行总结", prompt: "总结以下段落：", insertionMode: "replace" },
    ],
    defaultPdfPrompt: "结合这份 PDF 的内容进行分析。",
    previewSelectionText: "示例选中文本",

    shortcutListId: "zotero-gemini-shortcut-list",
    menuListId: "zotero-gemini-menu-list",
    pdfPromptId: "zotero-gemini-pdf-prompt",
    addOptionButtonId: "zotero-gemini-add-option-btn",
    resetButtonId: "zotero-gemini-reset-btn",
    saveStatusId: "zotero-gemini-save-status",
    nounExplainerToggleId: "zotero-gemini-noun-explainer-enabled",
    nounExplainerPreviewId: "zotero-gemini-noun-explainer-preview",
    defaultNounExplainerEnabled: true,
    previewParagraphText: "这是一段示例段落，其中包含示例选中文本这个名词。",

    init() {
        if (this.initialized) {
            return;
        }

        if (!this.controlsReady()) {
            this.scheduleInit();
            return;
        }

        this.initialized = true;
        this.render();
        this.bindEvents();
    },

    controlsReady() {
        return Boolean(this.getShortcutList())
            && Boolean(this.getMenuList())
            && Boolean(this.getPdfPromptInput())
            && Boolean(this.getNounExplainerToggle())
            && Boolean(this.getNounExplainerPreview())
            && Boolean(document.getElementById(this.addOptionButtonId))
            && Boolean(document.getElementById(this.resetButtonId))
            && Boolean(document.getElementById(this.saveStatusId));
    },

    scheduleInit() {
        if (this.initTimer || this.initAttempts >= this.maxInitAttempts) {
            return;
        }

        this.initTimer = window.setTimeout(() => {
            this.initTimer = null;
            this.initAttempts += 1;
            this.init();
        }, 150);
    },

    bindEvents() {
        const addButton = document.getElementById(this.addOptionButtonId);
        if (addButton && addButton.dataset.zoteroGeminiBound !== "true") {
            this.bindButtonAction(addButton, () => this.addMenuItem());
            addButton.dataset.zoteroGeminiBound = "true";
        }

        const resetButton = document.getElementById(this.resetButtonId);
        if (resetButton && resetButton.dataset.zoteroGeminiBound !== "true") {
            this.bindButtonAction(resetButton, () => this.resetDefaults());
            resetButton.dataset.zoteroGeminiBound = "true";
        }

        const pdfPromptInput = this.getPdfPromptInput();
        if (pdfPromptInput && pdfPromptInput.dataset.zoteroGeminiBound !== "true") {
            this.bindAutoSave(pdfPromptInput, () => this.persistAll());
            pdfPromptInput.dataset.zoteroGeminiBound = "true";
        }

        const nounExplainerToggle = this.getNounExplainerToggle();
        if (nounExplainerToggle && nounExplainerToggle.dataset.zoteroGeminiBound !== "true") {
            nounExplainerToggle.addEventListener("change", () => {
                this.updateNounExplainerPreview();
                this.persistAll();
            }, true);
            nounExplainerToggle.dataset.zoteroGeminiBound = "true";
        }
    },

    bindAutoSave(element, saveFn) {
        let timer = null;
        const schedule = () => {
            if (timer) {
                window.clearTimeout(timer);
            }
            timer = window.setTimeout(() => {
                timer = null;
                saveFn();
            }, 250);
        };

        element.addEventListener("input", schedule, true);
        element.addEventListener("change", saveFn, true);
        element.addEventListener("blur", saveFn, true);
    },

    bindButtonAction(element, action) {
        let lastHandledAt = 0;
        const handler = () => {
            const now = Date.now();
            if (now - lastHandledAt < 120) {
                return;
            }
            lastHandledAt = now;
            action();
        };

        element.addEventListener("command", handler, true);
        element.addEventListener("click", handler, true);
    },

    createHtmlElement(tagName, className, textContent) {
        const element = document.createElementNS(HTML_NS, tagName);
        if (className) {
            element.setAttribute("class", className);
        }
        if (typeof textContent === "string") {
            element.textContent = textContent;
        }
        return element;
    },

    createShortcutModifierSelect(value) {
        const select = this.createHtmlElement("select", "zg-select");
        select.dataset.field = "shortcut-modifiers";
        this.shortcutModifierOptions.forEach((option) => {
            const optionElement = this.createHtmlElement("option", "", option.label);
            optionElement.setAttribute("value", option.value);
            select.appendChild(optionElement);
        });
        select.value = value;
        return select;
    },

    createShortcutKeySelect(value) {
        const select = this.createHtmlElement("select", "zg-select");
        select.dataset.field = "shortcut-key";

        this.getShortcutKeyOptions().forEach((key) => {
            const optionElement = this.createHtmlElement("option", "", key);
            optionElement.setAttribute("value", key);
            select.appendChild(optionElement);
        });

        select.value = value;
        return select;
    },

    getShortcutKeyOptions() {
        return []
            .concat(Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ"))
            .concat(Array.from("0123456789"))
            .concat(["Tab", ";", "PageUp", "PageDown"])
            .concat(Array.from({ length: 12 }, (_, index) => `F${index + 1}`));
    },

    getShortcutList() {
        return document.getElementById(this.shortcutListId);
    },

    getMenuList() {
        return document.getElementById(this.menuListId);
    },

    getPdfPromptInput() {
        return document.getElementById(this.pdfPromptId);
    },

    getNounExplainerToggle() {
        return document.getElementById(this.nounExplainerToggleId);
    },

    getNounExplainerPreview() {
        return document.getElementById(this.nounExplainerPreviewId);
    },

    getSaveStatus() {
        return document.getElementById(this.saveStatusId);
    },

    cloneMenuConfig(config) {
        return config.map(function (item) {
            return {
                label: item.label,
                prompt: item.prompt,
                insertionMode: item.insertionMode,
            };
        });
    },

    decodePromptControlSequences(value) {
        return String(value || "")
            .replace(/\\n/g, "\n")
            .replace(/\/n/g, "\n");
    },

    normalizeInsertionMode(value) {
        return value === "append" ? "append" : this.defaultInsertionMode;
    },

    migrateBuiltInPrompt(value) {
        const prompt = typeof value === "string" ? value : "";
        const promptMap = {
            "请解释以下段落的含义：": "解释以下段落的含义：",
            "请总结以下段落：": "总结以下段落：",
            "请处理以下内容：": "处理以下内容：",
            "请结合这份 PDF 的内容进行分析。": "结合这份 PDF 的内容进行分析。",
        };
        return Object.prototype.hasOwnProperty.call(promptMap, prompt) ? promptMap[prompt] : prompt;
    },

    normalizeShortcutKey(value, fallback) {
        if (typeof value !== "string") {
            return fallback;
        }

        const trimmed = value.trim();
        if (!trimmed) {
            return fallback;
        }

        if (trimmed.length === 1) {
            return trimmed.toUpperCase();
        }

        if (/^f\d+$/i.test(trimmed)) {
            return trimmed.toUpperCase();
        }

        return trimmed[0].toUpperCase() + trimmed.slice(1);
    },

    normalizeShortcutModifiers(value, fallback) {
        if (!Array.isArray(value)) {
            return fallback.slice();
        }

        const modifiers = value
            .filter((item) => typeof item === "string")
            .map((item) => item.trim().toLowerCase())
            .filter((item) => item === "accel" || item === "shift" || item === "alt");

        return Array.from(new Set(modifiers));
    },

    normalizeShortcutConfig(value, fallback) {
        if (!value || typeof value !== "object") {
            return { key: fallback.key, modifiers: fallback.modifiers.slice() };
        }

        return {
            key: this.normalizeShortcutKey(value.key, fallback.key),
            modifiers: this.normalizeShortcutModifiers(value.modifiers, fallback.modifiers),
        };
    },

    formatShortcutModifiersValue(modifiers) {
        return modifiers.join(",");
    },

    parseShortcutModifiersValue(value) {
        if (typeof value !== "string" || !value.trim()) {
            return [];
        }
        return value
            .split(",")
            .map((item) => item.trim().toLowerCase())
            .filter((item) => item === "accel" || item === "shift" || item === "alt");
    },

    formatShortcutLabel(config) {
        const parts = [];
        if (config.modifiers.includes("accel")) {
            parts.push("Ctrl");
        }
        if (config.modifiers.includes("shift")) {
            parts.push("Shift");
        }
        if (config.modifiers.includes("alt")) {
            parts.push("Alt");
        }
        parts.push(config.key);
        return parts.join(" + ");
    },

    readStringPref(prefKey, fallback) {
        try {
            if (!Services.prefs.prefHasUserValue(prefKey)) {
                return fallback;
            }
            const value = Services.prefs.getStringPref(prefKey);
            return typeof value === "string" ? value : fallback;
        } catch (error) {
            return fallback;
        }
    },

    writeStringPref(prefKey, value) {
        Services.prefs.setStringPref(prefKey, value);
    },

    readBoolPref(prefKey, fallback) {
        try {
            if (!Services.prefs.prefHasUserValue(prefKey)) {
                return fallback;
            }
            return Services.prefs.getBoolPref(prefKey);
        } catch (error) {
            return fallback;
        }
    },

    writeBoolPref(prefKey, value) {
        Services.prefs.setBoolPref(prefKey, Boolean(value));
    },

    loadLegacyInsertionMode() {
        return this.normalizeInsertionMode(this.readStringPref(this.legacyInsertionModePrefKey, this.defaultInsertionMode));
    },

    normalizeMenuConfig(parsed, fallbackInsertionMode) {
        if (!Array.isArray(parsed)) {
            return [];
        }

        return parsed
            .map((item) => {
                if (!item || typeof item !== "object") {
                    return null;
                }

                const label = typeof item.label === "string" ? item.label.trim() : "";
                const prompt = typeof item.prompt === "string" ? this.migrateBuiltInPrompt(item.prompt) : "";
                const insertionMode = this.normalizeInsertionMode(item.insertionMode || fallbackInsertionMode);
                if (!label) {
                    return null;
                }
                return { label, prompt, insertionMode };
            })
            .filter(Boolean);
    },

    loadMenuConfig() {
        const fallbackInsertionMode = this.loadLegacyInsertionMode();

        try {
            const rawValue = this.readStringPref(this.menuPrefKey, "");
            if (rawValue) {
                const normalized = this.normalizeMenuConfig(JSON.parse(rawValue), fallbackInsertionMode);
                if (normalized.length) {
                    return normalized;
                }
            }
        } catch (error) {
            Zotero.debug("[Gemini] Menu config parse error: " + error);
        }

        const legacyConfig = this.legacyMenuFields
            .map((field, index) => {
                const fallback = this.defaultMenuConfig[index] || {
                    label: "",
                    prompt: "",
                    insertionMode: fallbackInsertionMode,
                };
                const label = this.readStringPref(field.labelPref, fallback.label);
                const prompt = this.migrateBuiltInPrompt(this.readStringPref(field.promptPref, fallback.prompt));
                if (!label) {
                    return null;
                }
                return { label, prompt, insertionMode: fallbackInsertionMode };
            })
            .filter(Boolean);

        if (legacyConfig.length) {
            return legacyConfig;
        }

        return this.cloneMenuConfig(this.defaultMenuConfig);
    },

    loadPdfPrompt() {
        return this.migrateBuiltInPrompt(this.readStringPref(this.pdfPromptPrefKey, this.defaultPdfPrompt));
    },

    loadNounExplainerEnabled() {
        return this.readBoolPref(this.nounExplainerPrefKey, this.defaultNounExplainerEnabled);
    },

    buildNounExplainerPreview() {
        return `解释“${this.previewParagraphText}”中的“${this.previewSelectionText}”是什么意思？`;
    },

    updateNounExplainerPreview() {
        const preview = this.getNounExplainerPreview();
        const toggle = this.getNounExplainerToggle();
        if (!preview) {
            return;
        }

        if (!toggle?.checked) {
            preview.textContent = "关闭后，划词菜单里不会显示“名词解释”。";
            return;
        }

        preview.textContent = this.buildNounExplainerPreview();
    },

    loadShortcutConfig(field) {
        const rawValue = this.readStringPref(field.prefKey, "");
        if (!rawValue) {
            return this.normalizeShortcutConfig(field.defaultValue, field.defaultValue);
        }

        try {
            return this.normalizeShortcutConfig(JSON.parse(rawValue), field.defaultValue);
        } catch (error) {
            Zotero.debug("[Gemini] Shortcut config parse error: " + error);
            return this.normalizeShortcutConfig(field.defaultValue, field.defaultValue);
        }
    },

    render() {
        this.renderShortcutItems();
        this.renderMenuItems(this.loadMenuConfig());

        const pdfPromptInput = this.getPdfPromptInput();
        if (pdfPromptInput) {
            pdfPromptInput.value = this.loadPdfPrompt();
        }

        const nounExplainerToggle = this.getNounExplainerToggle();
        if (nounExplainerToggle) {
            nounExplainerToggle.checked = this.loadNounExplainerEnabled();
        }
        this.updateNounExplainerPreview();
    },

    renderShortcutItems() {
        const list = this.getShortcutList();
        if (!list) {
            return;
        }

        list.textContent = "";
        this.shortcutFields.forEach((field) => {
            list.appendChild(this.createShortcutItem(field, this.loadShortcutConfig(field)));
        });
        this.updateShortcutMeta();
    },

    createShortcutItem(field, config) {
        const item = this.createHtmlElement("div", "zg-shortcut-item");
        item.dataset.shortcutId = field.id;

        const header = this.createHtmlElement("div", "zg-item-header");
        const title = this.createHtmlElement("div", "zg-item-title", field.title);
        header.appendChild(title);
        item.appendChild(header);

        const desc = this.createHtmlElement("p", "zg-item-desc", field.description);
        item.appendChild(desc);

        const grid = this.createHtmlElement("div", "zg-grid");

        const modifierGroup = this.createHtmlElement("div", "zg-field-group");
        const modifierLabel = this.createHtmlElement("label", "zg-field-label", "修饰键");
        const modifierSelect = this.createShortcutModifierSelect(this.formatShortcutModifiersValue(config.modifiers));
        this.bindAutoSave(modifierSelect, () => this.persistAll());
        modifierSelect.addEventListener("change", () => this.updateShortcutMeta(), true);
        modifierGroup.appendChild(modifierLabel);
        modifierGroup.appendChild(modifierSelect);
        grid.appendChild(modifierGroup);

        const keyGroup = this.createHtmlElement("div", "zg-field-group");
        const keyLabel = this.createHtmlElement("label", "zg-field-label", "主键");
        const keySelect = this.createShortcutKeySelect(config.key);
        this.bindAutoSave(keySelect, () => this.persistAll());
        keySelect.addEventListener("change", () => this.updateShortcutMeta(), true);
        keyGroup.appendChild(keyLabel);
        keyGroup.appendChild(keySelect);
        grid.appendChild(keyGroup);

        item.appendChild(grid);

        const preview = this.createHtmlElement("div", "zg-shortcut-note");
        preview.dataset.role = "shortcut-preview";
        item.appendChild(preview);

        const status = this.createHtmlElement("div", "zg-shortcut-note");
        status.dataset.role = "shortcut-status";
        item.appendChild(status);

        return item;
    },

    renderMenuItems(configs) {
        const list = this.getMenuList();
        if (!list) {
            return;
        }

        list.textContent = "";
        configs.forEach((config) => {
            list.appendChild(this.createMenuItem(config));
        });
        this.updateMenuItemMeta();
    },

    createMenuItem(config) {
        const item = this.createHtmlElement("div", "zg-menu-item");

        const header = this.createHtmlElement("div", "zg-item-header");
        const title = this.createHtmlElement("div", "zg-item-title", "划词按钮");
        title.dataset.role = "title";
        header.appendChild(title);

        const removeButton = this.createHtmlElement("button", "zg-delete-button", "删除");
        removeButton.setAttribute("type", "button");
        removeButton.dataset.role = "delete";
        removeButton.addEventListener("click", () => this.removeMenuItem(item), true);
        header.appendChild(removeButton);
        item.appendChild(header);

        const labelGroup = this.createHtmlElement("div", "zg-field-group");
        const labelTitle = this.createHtmlElement("label", "zg-field-label", "按钮名称");
        const labelInput = this.createHtmlElement("input", "zg-input");
        labelInput.setAttribute("type", "text");
        labelInput.value = config.label;
        labelInput.dataset.field = "label";
        this.bindAutoSave(labelInput, () => this.persistAll());
        labelGroup.appendChild(labelTitle);
        labelGroup.appendChild(labelInput);
        item.appendChild(labelGroup);

        const promptGroup = this.createHtmlElement("div", "zg-field-group");
        const promptTitle = this.createHtmlElement("label", "zg-field-label", "提示词");
        const promptInput = this.createHtmlElement("textarea", "zg-textarea");
        promptInput.value = config.prompt;
        promptInput.dataset.field = "prompt";
        this.bindAutoSave(promptInput, () => this.persistAll());
        promptInput.addEventListener("input", () => this.updateMenuItemPreview(item), true);
        promptInput.addEventListener("change", () => this.updateMenuItemPreview(item), true);
        promptGroup.appendChild(promptTitle);
        promptGroup.appendChild(promptInput);
        item.appendChild(promptGroup);

        const modeGroup = this.createHtmlElement("div", "zg-field-group");
        const modeTitle = this.createHtmlElement("label", "zg-field-label", "插入逻辑");
        const modeSelect = this.createHtmlElement("select", "zg-select");
        modeSelect.dataset.field = "insertion-mode";
        const replaceOption = this.createHtmlElement("option", "", "替换现有输入");
        replaceOption.setAttribute("value", "replace");
        modeSelect.appendChild(replaceOption);
        const appendOption = this.createHtmlElement("option", "", "追加到现有输入后");
        appendOption.setAttribute("value", "append");
        modeSelect.appendChild(appendOption);
        modeSelect.value = this.normalizeInsertionMode(config.insertionMode);
        this.bindAutoSave(modeSelect, () => this.persistAll());
        const modeHelp = this.createHtmlElement(
            "div",
            "zg-preview-note",
            "替换会清空输入框后写入；追加会保留现有内容，并在后面补充新内容。",
        );
        modeGroup.appendChild(modeTitle);
        modeGroup.appendChild(modeSelect);
        modeGroup.appendChild(modeHelp);
        item.appendChild(modeGroup);

        const previewGroup = this.createHtmlElement("div", "zg-field-group");
        const previewTitle = this.createHtmlElement("label", "zg-field-label", "实际发送预览");
        const previewNote = this.createHtmlElement(
            "div",
            "zg-preview-note",
            "这里只显示这次要插入的文本本身；如果要换行，请在提示词里写 /n 或 \\n。",
        );
        const previewContent = this.createHtmlElement("pre", "zg-preview");
        previewContent.dataset.role = "preview";
        previewGroup.appendChild(previewTitle);
        previewGroup.appendChild(previewNote);
        previewGroup.appendChild(previewContent);
        item.appendChild(previewGroup);

        this.updateMenuItemPreview(item);
        return item;
    },

    buildSelectionPromptPreview(prefix) {
        const trimmedPrefix = typeof prefix === "string" ? prefix.trim() : "";
        const safePrefix = this.decodePromptControlSequences(trimmedPrefix);
        return safePrefix ? `${safePrefix}${this.previewSelectionText}` : this.previewSelectionText;
    },

    updateMenuItemPreview(item) {
        if (!item) {
            return;
        }

        const promptInput = item.querySelector('[data-field="prompt"]');
        const previewContent = item.querySelector('[data-role="preview"]');
        if (!promptInput || !previewContent) {
            return;
        }

        previewContent.textContent = this.buildSelectionPromptPreview(promptInput.value);
    },

    updateMenuItemMeta() {
        const list = this.getMenuList();
        if (!list) {
            return;
        }

        const items = Array.from(list.children);
        items.forEach((item, index) => {
            const title = item.querySelector('[data-role="title"]');
            if (title) {
                title.textContent = `划词按钮 ${index + 1}`;
            }

            const removeButton = item.querySelector('[data-role="delete"]');
            if (removeButton) {
                removeButton.disabled = items.length <= 1;
            }
        });
    },

    collectShortcutConfig(item, field) {
        const modifierSelect = item.querySelector('[data-field="shortcut-modifiers"]');
        const keySelect = item.querySelector('[data-field="shortcut-key"]');
        const config = {
            key: keySelect && typeof keySelect.value === "string" ? keySelect.value : field.defaultValue.key,
            modifiers: modifierSelect ? this.parseShortcutModifiersValue(modifierSelect.value) : field.defaultValue.modifiers,
        };
        return this.normalizeShortcutConfig(config, field.defaultValue);
    },

    updateShortcutMeta() {
        const list = this.getShortcutList();
        if (!list) {
            return;
        }

        const items = Array.from(list.children);
        const labelCounts = {};

        items.forEach((item) => {
            const field = this.shortcutFields.find((candidate) => candidate.id === item.dataset.shortcutId);
            if (!field) {
                return;
            }
            const config = this.collectShortcutConfig(item, field);
            const label = this.formatShortcutLabel(config);
            labelCounts[label] = (labelCounts[label] || 0) + 1;

            const preview = item.querySelector('[data-role="shortcut-preview"]');
            if (preview) {
                preview.textContent = "当前组合：" + label;
            }
        });

        items.forEach((item) => {
            const field = this.shortcutFields.find((candidate) => candidate.id === item.dataset.shortcutId);
            if (!field) {
                return;
            }
            const config = this.collectShortcutConfig(item, field);
            const label = this.formatShortcutLabel(config);
            const status = item.querySelector('[data-role="shortcut-status"]');
            if (!status) {
                return;
            }

            status.className = "zg-shortcut-note";

            if (labelCounts[label] > 1) {
                status.textContent = "这个快捷键和插件里的另一个动作重复了，建议换一个。";
                status.classList.add("zg-shortcut-note-warning");
                return;
            }

            const occupiedReason = this.shortcutOccupiedMap[label];
            if (occupiedReason) {
                status.textContent = "注意：" + label + " 通常已被 " + occupiedReason + " 占用。";
                status.classList.add("zg-shortcut-note-warning");
                return;
            }

            status.textContent = "当前组合看起来可用。";
        });
    },

    collectMenuConfig() {
        const list = this.getMenuList();
        if (!list) {
            return this.cloneMenuConfig(this.defaultMenuConfig);
        }

        const items = Array.from(list.children)
            .map((item) => {
                const labelInput = item.querySelector('[data-field="label"]');
                const promptInput = item.querySelector('[data-field="prompt"]');
                const modeSelect = item.querySelector('[data-field="insertion-mode"]');
                const label = labelInput && typeof labelInput.value === "string" ? labelInput.value.trim() : "";
                const prompt = promptInput && typeof promptInput.value === "string" ? promptInput.value : "";
                const insertionMode = modeSelect && typeof modeSelect.value === "string"
                    ? this.normalizeInsertionMode(modeSelect.value)
                    : this.defaultInsertionMode;
                if (!label) {
                    return null;
                }
                return { label, prompt, insertionMode };
            })
            .filter(Boolean);

        return items.length ? items : this.cloneMenuConfig(this.defaultMenuConfig);
    },

    persistAll() {
        const menuConfig = this.collectMenuConfig();
        const pdfPromptInput = this.getPdfPromptInput();
        const nounExplainerToggle = this.getNounExplainerToggle();
        const pdfPromptValue = pdfPromptInput && typeof pdfPromptInput.value === "string"
            ? pdfPromptInput.value
            : "";
        const nounExplainerEnabled = Boolean(nounExplainerToggle?.checked);

        this.shortcutFields.forEach((field) => {
            const item = this.getShortcutList()?.querySelector(`[data-shortcut-id="${field.id}"]`);
            if (!item) {
                return;
            }
            const config = this.collectShortcutConfig(item, field);
            this.writeStringPref(field.prefKey, JSON.stringify(config));
        });

        this.writeStringPref(this.menuPrefKey, JSON.stringify(menuConfig));
        this.syncLegacyMenuPrefs(menuConfig);
        this.writeStringPref(this.pdfPromptPrefKey, pdfPromptValue);
        this.writeBoolPref(this.nounExplainerPrefKey, nounExplainerEnabled);
        Services.prefs.savePrefFile(null);
        this.showSavedStatus();
        this.updateShortcutMeta();
        this.updateNounExplainerPreview();
    },

    syncLegacyMenuPrefs(menuConfig) {
        this.legacyMenuFields.forEach((field, index) => {
            const config = menuConfig[index];
            if (config) {
                this.writeStringPref(field.labelPref, config.label);
                this.writeStringPref(field.promptPref, config.prompt);
                return;
            }

            try {
                Services.prefs.clearUserPref(field.labelPref);
            } catch (error) {
            }
            try {
                Services.prefs.clearUserPref(field.promptPref);
            } catch (error) {
            }
        });
    },

    addMenuItem() {
        const list = this.getMenuList();
        if (!list) {
            return;
        }

        const nextIndex = list.children.length + 1;
        const item = this.createMenuItem({
            label: `AI 新选项 ${nextIndex}`,
            prompt: "处理以下内容：",
            insertionMode: this.defaultInsertionMode,
        });
        list.appendChild(item);
        this.updateMenuItemMeta();
        this.persistAll();
        item.querySelector('[data-field="label"]')?.focus();
    },

    removeMenuItem(item) {
        const list = this.getMenuList();
        if (!list || list.children.length <= 1) {
            return;
        }

        item.remove();
        this.updateMenuItemMeta();
        this.persistAll();
    },

    resetDefaults() {
        try {
            Services.prefs.clearUserPref(this.menuPrefKey);
        } catch (error) {
        }
        try {
            Services.prefs.clearUserPref(this.pdfPromptPrefKey);
        } catch (error) {
        }
        try {
            Services.prefs.clearUserPref(this.legacyInsertionModePrefKey);
        } catch (error) {
        }
        try {
            Services.prefs.clearUserPref(this.nounExplainerPrefKey);
        } catch (error) {
        }

        this.shortcutFields.forEach((field) => {
            try {
                Services.prefs.clearUserPref(field.prefKey);
            } catch (error) {
            }
        });

        this.legacyMenuFields.forEach((field) => {
            try {
                Services.prefs.clearUserPref(field.labelPref);
            } catch (error) {
            }
            try {
                Services.prefs.clearUserPref(field.promptPref);
            } catch (error) {
            }
        });

        Services.prefs.savePrefFile(null);
        this.render();
        this.persistAll();
    },

    showSavedStatus() {
        const status = this.getSaveStatus();
        if (!status) {
            return;
        }

        status.style.visibility = "visible";
        if (this.saveStatusTimer) {
            window.clearTimeout(this.saveStatusTimer);
        }
        this.saveStatusTimer = window.setTimeout(() => {
            status.style.visibility = "hidden";
        }, 1200);
    },
};

if (typeof window !== "undefined") {
    ZoteroGeminiPreferences.init();
    window.addEventListener("load", () => ZoteroGeminiPreferences.init(), { once: true });
}

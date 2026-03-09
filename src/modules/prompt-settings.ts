export type InsertionMode = "replace" | "append";

export type MenuConfig = {
    label: string;
    prompt: string;
    insertionMode: InsertionMode;
};

export const PREF_KEY_MENU_CONFIG = "extensions.zotero-gemini.menu-config";
export const PREF_KEY_ATTACH_PDF_PROMPT = "extensions.zotero-gemini.attach-pdf-prompt";
export const PREF_KEY_NOUN_EXPLAINER_ENABLED = "extensions.zotero-gemini.noun-explainer-enabled";
export const LEGACY_PREF_KEY_INSERTION_MODE = "extensions.zotero-gemini.insertion-mode";
export const PREF_KEY_SELECTION_LABEL_1 = "extensions.zotero-gemini.selection-label-1";
export const PREF_KEY_SELECTION_PROMPT_1 = "extensions.zotero-gemini.selection-prompt-1";
export const PREF_KEY_SELECTION_LABEL_2 = "extensions.zotero-gemini.selection-label-2";
export const PREF_KEY_SELECTION_PROMPT_2 = "extensions.zotero-gemini.selection-prompt-2";

export const DEFAULT_INSERTION_MODE: InsertionMode = "replace";
export const DEFAULT_NOUN_EXPLAINER_ENABLED = true;
export const DEFAULT_MENU_CONFIG: MenuConfig[] = [
    { label: "AI 解释含义", prompt: "解释以下段落的含义：", insertionMode: DEFAULT_INSERTION_MODE },
    { label: "AI 进行总结", prompt: "总结以下段落：", insertionMode: DEFAULT_INSERTION_MODE },
];
export const DEFAULT_ATTACH_PDF_PROMPT = "结合这份 PDF 的内容进行分析。";

const LEGACY_BUILT_IN_PROMPT_MAP: Record<string, string> = {
    "请解释以下段落的含义：": "解释以下段落的含义：",
    "请总结以下段落：": "总结以下段落：",
    "请处理以下内容：": "处理以下内容：",
    "请结合这份 PDF 的内容进行分析。": "结合这份 PDF 的内容进行分析。",
};

export function decodePromptControlSequences(value: string) {
    return String(value || "")
        .replace(/\\n/g, "\n")
        .replace(/\/n/g, "\n");
}

export function migrateBuiltInPrompt(value: string) {
    return LEGACY_BUILT_IN_PROMPT_MAP[value] || value;
}

export function cloneMenuConfigs(configs: MenuConfig[]) {
    return configs.map((config) => ({ ...config }));
}

export function normalizeInsertionMode(value: unknown): InsertionMode {
    return value === "append" ? "append" : DEFAULT_INSERTION_MODE;
}

function getLegacyInsertionMode() {
    try {
        return normalizeInsertionMode(Zotero.Prefs.get(LEGACY_PREF_KEY_INSERTION_MODE, true));
    } catch (error) {
        Zotero.debug("[Gemini] Error reading legacy insertion mode pref: " + error);
        return DEFAULT_INSERTION_MODE;
    }
}

export function normalizeMenuConfigs(value: unknown, fallbackInsertionMode = DEFAULT_INSERTION_MODE) {
    if (!Array.isArray(value)) {
        return [] as MenuConfig[];
    }

    return value
        .map((item) => {
            if (!item || typeof item !== "object") {
                return null;
            }

            const label = typeof (item as any).label === "string" ? (item as any).label.trim() : "";
            const prompt = typeof (item as any).prompt === "string" ? migrateBuiltInPrompt((item as any).prompt) : "";
            const insertionMode = normalizeInsertionMode((item as any).insertionMode ?? fallbackInsertionMode);
            if (!label) {
                return null;
            }

            return { label, prompt, insertionMode };
        })
        .filter((item): item is MenuConfig => Boolean(item));
}

export function getMenuConfigs() {
    const fallbackInsertionMode = getLegacyInsertionMode();

    try {
        const prefValue = Zotero.Prefs.get(PREF_KEY_MENU_CONFIG, true);
        if (typeof prefValue === "string" && prefValue.trim()) {
            const normalized = normalizeMenuConfigs(JSON.parse(prefValue), fallbackInsertionMode);
            if (normalized.length) {
                return normalized;
            }
        }
    } catch (error) {
        Zotero.debug("[Gemini] Error reading menu config pref: " + error);
    }

    const promptConfigs = [
        {
            labelPref: PREF_KEY_SELECTION_LABEL_1,
            promptPref: PREF_KEY_SELECTION_PROMPT_1,
            fallback: DEFAULT_MENU_CONFIG[0],
        },
        {
            labelPref: PREF_KEY_SELECTION_LABEL_2,
            promptPref: PREF_KEY_SELECTION_PROMPT_2,
            fallback: DEFAULT_MENU_CONFIG[1],
        },
    ];

    const explicitConfigs = promptConfigs
        .map(({ labelPref, promptPref, fallback }) => {
            try {
                const labelValue = Zotero.Prefs.get(labelPref, true);
                const promptValue = Zotero.Prefs.get(promptPref, true);
                const label = typeof labelValue === "string" && labelValue.trim() ? labelValue.trim() : fallback.label;
                const prompt = typeof promptValue === "string" ? migrateBuiltInPrompt(promptValue) : fallback.prompt;
                if (!label) {
                    return null;
                }
                return { label, prompt, insertionMode: fallbackInsertionMode };
            } catch (error) {
                Zotero.debug("[Gemini] Error reading selection prompt pref: " + error);
                return { ...fallback, insertionMode: fallbackInsertionMode };
            }
        })
        .filter((item): item is MenuConfig => Boolean(item));

    if (explicitConfigs.length) {
        return explicitConfigs;
    }

    return cloneMenuConfigs(DEFAULT_MENU_CONFIG);
}

export function normalizeAttachPdfPrompt(value: unknown) {
    if (typeof value !== "string") {
        return DEFAULT_ATTACH_PDF_PROMPT;
    }

    return decodePromptControlSequences(migrateBuiltInPrompt(value));
}

export function getNounExplainerEnabled() {
    try {
        const value = Zotero.Prefs.get(PREF_KEY_NOUN_EXPLAINER_ENABLED, true);
        return typeof value === "boolean" ? value : DEFAULT_NOUN_EXPLAINER_ENABLED;
    } catch (error) {
        Zotero.debug("[Gemini] Error reading noun explainer pref: " + error);
        return DEFAULT_NOUN_EXPLAINER_ENABLED;
    }
}

export function getAttachPdfPrompt() {
    try {
        return normalizeAttachPdfPrompt(Zotero.Prefs.get(PREF_KEY_ATTACH_PDF_PROMPT, true));
    } catch (error) {
        Zotero.debug("[AI Sidebar] Error reading PDF prompt pref: " + error);
        return DEFAULT_ATTACH_PDF_PROMPT;
    }
}

export function buildSelectionPrompt(prefix: string, text: string) {
    const trimmedPrefix = typeof prefix === "string" ? prefix.trim() : "";
    const expandedPrefix = decodePromptControlSequences(migrateBuiltInPrompt(trimmedPrefix));
    return expandedPrefix ? `${expandedPrefix}${text}` : text;
}

function normalizePromptWhitespace(value: string) {
    return String(value || "")
        .replace(/\s+/g, " ")
        .trim();
}

function normalizeSelectedTerm(value: string) {
    return normalizePromptWhitespace(value)
        .replace(/^[\s"'“”‘’《》【】（）()「」『』〔〕[\]{}<>:：,，.;；!！?？]+/g, "")
        .replace(/[\s"'“”‘’《》【】（）()「」『』〔〕[\]{}<>:：,，.;；!！?？]+$/g, "")
        .trim();
}

function trimPromptParagraph(paragraph: string, selectedText: string, maxLength = 220) {
    const normalizedParagraph = normalizePromptWhitespace(paragraph);
    const normalizedSelectedText = normalizeSelectedTerm(selectedText);
    if (!normalizedParagraph || normalizedParagraph.length <= maxLength) {
        return normalizedParagraph;
    }

    if (!normalizedSelectedText) {
        return normalizedParagraph.slice(0, maxLength - 1).trimEnd() + "…";
    }

    const matchIndex = normalizedParagraph.indexOf(normalizedSelectedText);
    if (matchIndex < 0) {
        return normalizedParagraph.slice(0, maxLength - 1).trimEnd() + "…";
    }

    const targetLength = maxLength - 2;
    const prefixLength = Math.min(80, Math.max(40, Math.floor(targetLength * 0.4)));
    const start = Math.max(0, matchIndex - prefixLength);
    const end = Math.min(normalizedParagraph.length, start + targetLength);
    const clipped = normalizedParagraph.slice(start, end).trim();
    const prefix = start > 0 ? "…" : "";
    const suffix = end < normalizedParagraph.length ? "…" : "";
    return `${prefix}${clipped}${suffix}`;
}

export function buildNounExplainPrompt(selectedText: string, paragraphText: string) {
    const normalizedSelectedText = normalizeSelectedTerm(selectedText);
    const normalizedParagraphText = trimPromptParagraph(paragraphText, normalizedSelectedText);

    if (!normalizedSelectedText && !normalizedParagraphText) {
        return "";
    }

    if (!normalizedSelectedText) {
        return `解释这段内容的含义：${normalizedParagraphText}`;
    }

    if (!normalizedParagraphText || normalizedParagraphText === normalizedSelectedText) {
        return `解释“${normalizedSelectedText}”在当前上下文中的含义。`;
    }

    return `解释“${normalizedParagraphText}”中的“${normalizedSelectedText}”是什么意思？`;
}

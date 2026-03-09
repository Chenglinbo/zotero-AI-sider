export type ShortcutActionKey = "toggle-sidebar" | "attach-pdf" | "cycle-provider";

export type ShortcutConfig = {
    key: string;
    modifiers: string[];
};

export const PREF_KEY_SHORTCUT_TOGGLE_SIDEBAR = "extensions.zotero-gemini.shortcut-toggle-sidebar";
export const PREF_KEY_SHORTCUT_ATTACH_PDF = "extensions.zotero-gemini.shortcut-attach-pdf";
export const PREF_KEY_SHORTCUT_CYCLE_PROVIDER = "extensions.zotero-gemini.shortcut-cycle-provider";

export const SHORTCUT_PREF_KEYS = [
    PREF_KEY_SHORTCUT_TOGGLE_SIDEBAR,
    PREF_KEY_SHORTCUT_ATTACH_PDF,
    PREF_KEY_SHORTCUT_CYCLE_PROVIDER,
] as const;

const ALLOWED_MODIFIERS = new Set(["accel", "shift", "alt"]);
const ALLOWED_KEYS = new Set([
    ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    ..."0123456789",
    "Tab",
    ";",
    "PageUp",
    "PageDown",
    ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
]);

export const DEFAULT_SHORTCUTS: Record<ShortcutActionKey, ShortcutConfig> = {
    "toggle-sidebar": { key: "E", modifiers: ["accel"] },
    "attach-pdf": { key: "D", modifiers: ["accel"] },
    "cycle-provider": { key: "Tab", modifiers: [] },
};

const PREF_KEY_BY_ACTION: Record<ShortcutActionKey, string> = {
    "toggle-sidebar": PREF_KEY_SHORTCUT_TOGGLE_SIDEBAR,
    "attach-pdf": PREF_KEY_SHORTCUT_ATTACH_PDF,
    "cycle-provider": PREF_KEY_SHORTCUT_CYCLE_PROVIDER,
};

function normalizeKey(value: unknown, fallback: string) {
    if (typeof value !== "string") {
        return fallback;
    }

    const trimmed = value.trim();
    if (!trimmed) {
        return fallback;
    }

    if (trimmed.length === 1) {
        const normalizedChar = trimmed.toUpperCase();
        return ALLOWED_KEYS.has(normalizedChar) ? normalizedChar : fallback;
    }

    const normalizedNamedKey = trimmed[0].toUpperCase() + trimmed.slice(1);
    return ALLOWED_KEYS.has(normalizedNamedKey) ? normalizedNamedKey : fallback;
}

function normalizeModifiers(value: unknown, fallback: string[]) {
    if (!Array.isArray(value)) {
        return [...fallback];
    }

    const modifiers = value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().toLowerCase())
        .filter((item) => ALLOWED_MODIFIERS.has(item));

    return Array.from(new Set(modifiers));
}

export function normalizeShortcutConfig(value: unknown, fallback: ShortcutConfig): ShortcutConfig {
    if (!value || typeof value !== "object") {
        return { ...fallback };
    }

    const key = normalizeKey((value as any).key, fallback.key);
    const modifiers = normalizeModifiers((value as any).modifiers, fallback.modifiers);
    return { key, modifiers };
}

export function getShortcutConfig(action: ShortcutActionKey) {
    const fallback = DEFAULT_SHORTCUTS[action];
    try {
        const prefKey = PREF_KEY_BY_ACTION[action];
        const prefValue = Zotero.Prefs.get(prefKey, true);
        if (typeof prefValue === "string" && prefValue.trim()) {
            return normalizeShortcutConfig(JSON.parse(prefValue), fallback);
        }
    } catch (error) {
        Zotero.debug("[AI Sidebar] Error reading shortcut pref: " + error);
    }

    return { ...fallback };
}

export function getShortcutConfigs(): Record<ShortcutActionKey, ShortcutConfig> {
    return {
        "toggle-sidebar": getShortcutConfig("toggle-sidebar"),
        "attach-pdf": getShortcutConfig("attach-pdf"),
        "cycle-provider": getShortcutConfig("cycle-provider"),
    };
}

export function getXULModifiers(shortcut: ShortcutConfig) {
    return shortcut.modifiers.join(",");
}

export function formatShortcutLabel(shortcut: ShortcutConfig) {
    const parts: string[] = [];
    if (shortcut.modifiers.includes("accel")) {
        parts.push("Ctrl");
    }
    if (shortcut.modifiers.includes("shift")) {
        parts.push("Shift");
    }
    if (shortcut.modifiers.includes("alt")) {
        parts.push("Alt");
    }
    parts.push(shortcut.key);
    return parts.join(" + ");
}

import {
    buildNounExplainPrompt,
    buildSelectionPrompt,
    getMenuConfigs,
    getNounExplainerEnabled,
    type InsertionMode,
} from "./modules/prompt-settings";
import {
    getShortcutConfig,
    getXULModifiers,
    SHORTCUT_PREF_KEYS,
    type ShortcutConfig,
} from "./modules/shortcut-settings";
import { SidebarView } from "./modules/sidebar";

const PLUGIN_ID = "zotero-gemini@cheng";

let sidebarViews: Map<Window, SidebarView> = new Map();
let readerListenersRegistered = false;
let shortcutPrefObserver: { observe: (subject: any, topic: string, data: string) => void } | null = null;

type SelectionContext = {
    text: string;
    paragraph: string;
};

function getTargetWindow(reader: any, doc?: Document) {
    const readerWindow = reader?._window || reader?._iframeWindow?.top;
    if (readerWindow && sidebarViews.has(readerWindow)) {
        return readerWindow as Window;
    }

    const docWindow = doc?.defaultView?.top;
    if (docWindow && sidebarViews.has(docWindow as Window)) {
        return docWindow as Window;
    }

    const focusedWindow = Zotero.getMainWindows().find((candidate) => candidate.document.hasFocus?.());
    if (focusedWindow && sidebarViews.has(focusedWindow as Window)) {
        return focusedWindow as Window;
    }

    return null;
}

function normalizeShortcutEventKey(key: string) {
    if (!key) {
        return "";
    }

    if (key.length === 1) {
        return key.toUpperCase();
    }

    if (/^f\d+$/i.test(key)) {
        return key.toUpperCase();
    }

    if (key === "PageUp" || key === "PageDown" || key === "Tab") {
        return key;
    }

    return key[0].toUpperCase() + key.slice(1);
}

function matchesShortcutEvent(win: Window, event: KeyboardEvent, shortcut: ShortcutConfig) {
    const eventKey = normalizeShortcutEventKey(event.key);
    if (!eventKey || eventKey !== shortcut.key) {
        return false;
    }

    const required = new Set(shortcut.modifiers);
    const isMac = win.navigator.platform.includes("Mac");
    const accelPressed = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (accelPressed !== required.has("accel")) {
        return false;
    }

    if (event.shiftKey !== required.has("shift")) {
        return false;
    }

    if (event.altKey !== required.has("alt")) {
        return false;
    }

    return true;
}

async function openPromptForWindow(targetWindow: Window | null, prompt: string, insertionMode: InsertionMode) {
    if (!targetWindow) return;
    const sidebar = sidebarViews.get(targetWindow);
    if (!sidebar) return;

    sidebar.toggle(true);
    await sidebar.injectPrompt(prompt, insertionMode);
}

function normalizeSelectionWhitespace(value: string) {
    return String(value || "")
        .replace(/\s+/g, " ")
        .trim();
}

function getNativeSelection(event: any): Selection | null {
    const readerSelection = event?.reader?._iframeWindow?.getSelection?.();
    if (readerSelection?.rangeCount) {
        return readerSelection;
    }

    const docSelection = event?.doc?.getSelection?.();
    if (docSelection?.rangeCount) {
        return docSelection;
    }

    return null;
}

function getSelectionAnchorElement(selection: Selection | null) {
    if (!selection?.rangeCount) {
        return null;
    }

    const range = selection.getRangeAt(0);
    const container = range.startContainer || range.commonAncestorContainer;
    if (!container) {
        return null;
    }

    if (container.nodeType === container.ELEMENT_NODE) {
        return container as Element;
    }

    return (container.parentElement || null) as Element | null;
}

function readTextFromElement(element: Element | null) {
    return normalizeSelectionWhitespace(element?.textContent || "");
}

function findNearestTextBlock(element: Element | null, selectedText: string) {
    const selected = normalizeSelectionWhitespace(selectedText);
    let current = element;

    while (current) {
        const text = readTextFromElement(current);
        const isReasonableLength = text.length >= selected.length && text.length <= 1200;
        if (text && isReasonableLength && (!selected || text.includes(selected))) {
            if (current.matches("p, li, dd, dt, blockquote, figcaption, caption, td, th, h1, h2, h3, h4, h5, h6, .paragraph")) {
                return text;
            }
        }
        current = current.parentElement;
    }

    current = element;
    while (current) {
        const text = readTextFromElement(current);
        const isReasonableLength = text.length >= selected.length && text.length <= 420;
        if (text && isReasonableLength && (!selected || text.includes(selected))) {
            return text;
        }
        current = current.parentElement;
    }

    return "";
}

function mergePdfFragments(parts: string[]) {
    return parts.reduce((result, part) => {
        const current = part.replace(/\s+/g, " ").trim();
        if (!current) {
            return result;
        }

        if (!result) {
            return current;
        }

        const previousChar = result[result.length - 1];
        const nextChar = current[0];
        const shouldInsertSpace = !/[\u4e00-\u9fff]/.test(previousChar) && !/[\u4e00-\u9fff]/.test(nextChar)
            && !/\s/.test(previousChar)
            && !/\s/.test(nextChar)
            && previousChar !== "-"
            && nextChar !== "-";

        return shouldInsertSpace ? `${result} ${current}` : `${result}${current}`;
    }, "");
}

type PdfChar = {
    c?: string;
    rect?: number[];
    inlineRect?: number[];
    ignorable?: boolean;
    isolated?: boolean;
    spaceAfter?: boolean;
    lineBreakAfter?: boolean;
    paragraphBreakAfter?: boolean;
};

function getPdfPrimaryView(reader: any) {
    return reader?._primaryView || reader?._internalReader?._primaryView || null;
}

async function getPdfPagesForAnnotation(reader: any, annotation: any) {
    const primaryView = getPdfPrimaryView(reader);
    if (!primaryView) {
        return null;
    }

    const pageIndexes: number[] = [];
    const primaryPageIndex = annotation?.position?.pageIndex;
    if (Number.isInteger(primaryPageIndex)) {
        pageIndexes.push(primaryPageIndex);
        if (Array.isArray(annotation?.position?.nextPageRects) && annotation.position.nextPageRects.length) {
            pageIndexes.push(primaryPageIndex + 1);
        }
    }

    for (const pageIndex of pageIndexes) {
        if (!primaryView._pdfPages?.[pageIndex] && typeof primaryView._ensureBasicPageData === "function") {
            await primaryView._ensureBasicPageData(pageIndex);
        }
    }

    return primaryView._pdfPages || null;
}

function getPdfCharRect(char: PdfChar) {
    return Array.isArray(char?.rect) && char.rect.length === 4
        ? char.rect
        : Array.isArray(char?.inlineRect) && char.inlineRect.length === 4
            ? char.inlineRect
            : null;
}

function getRectCenter(rect: number[]) {
    return [
        (rect[0] + rect[2]) / 2,
        (rect[1] + rect[3]) / 2,
    ] as const;
}

function pointInsideRect(x: number, y: number, rect: number[]) {
    return x >= rect[0] && x <= rect[2] && y >= rect[1] && y <= rect[3];
}

function rectDistance(rectA: number[], rectB: number[]) {
    const [ax, ay] = getRectCenter(rectA);
    const [bx, by] = getRectCenter(rectB);
    return Math.hypot(ax - bx, ay - by);
}

function findClosestCharOffset(chars: PdfChar[], rect: number[], reverse = false) {
    let bestOffset = -1;
    let bestDistance = Number.POSITIVE_INFINITY;

    const indices = reverse
        ? Array.from({ length: chars.length }, (_, index) => chars.length - index - 1)
        : Array.from({ length: chars.length }, (_, index) => index);

    for (const index of indices) {
        const charRect = getPdfCharRect(chars[index]);
        if (!charRect) {
            continue;
        }

        const distance = rectDistance(charRect, rect);
        if (distance < bestDistance) {
            bestDistance = distance;
            bestOffset = index;
        }
    }

    return bestOffset;
}

function findSelectionOffsetByRect(chars: PdfChar[], rect: number[], reverse = false) {
    const indices = reverse
        ? Array.from({ length: chars.length }, (_, index) => chars.length - index - 1)
        : Array.from({ length: chars.length }, (_, index) => index);

    for (const index of indices) {
        const charRect = getPdfCharRect(chars[index]);
        if (!charRect) {
            continue;
        }

        const [centerX, centerY] = getRectCenter(charRect);
        if (pointInsideRect(centerX, centerY, rect)) {
            return index;
        }
    }

    return findClosestCharOffset(chars, rect, reverse);
}

function getPdfTextFromChars(chars: PdfChar[]) {
    const textParts: string[] = [];
    chars.forEach((char) => {
        if (!char?.ignorable) {
            textParts.push(char?.c || "");
            if (char?.spaceAfter || char?.lineBreakAfter) {
                textParts.push(" ");
            }
        }

        if (!char?.ignorable && char?.paragraphBreakAfter) {
            textParts.push(" ");
        }
    });
    return textParts.join("").trim();
}

function extractPdfRangeByRects(chars: PdfChar[], rects: number[][]) {
    if (!chars.length || !Array.isArray(rects) || !rects.length) {
        return null;
    }

    const startOffset = findSelectionOffsetByRect(chars, rects[0], false);
    const endCharOffset = findSelectionOffsetByRect(chars, rects[rects.length - 1], true);
    if (startOffset < 0 || endCharOffset < 0) {
        return null;
    }

    const endOffset = Math.min(chars.length, Math.max(startOffset, endCharOffset) + 1);
    const normalizedStart = Math.min(startOffset, endCharOffset);
    if (normalizedStart >= endOffset) {
        return null;
    }

    return {
        start: normalizedStart,
        end: endOffset,
    };
}

function findParagraphStart(chars: PdfChar[], offset: number) {
    let index = Math.max(0, Math.min(offset, chars.length));
    while (index > 0) {
        if (chars[index - 1]?.paragraphBreakAfter) {
            break;
        }
        index -= 1;
    }
    return index;
}

function findParagraphEnd(chars: PdfChar[], offset: number) {
    let index = Math.max(0, Math.min(offset, chars.length));
    while (index < chars.length) {
        if (chars[index - 1]?.paragraphBreakAfter) {
            break;
        }
        index += 1;
    }
    return index;
}

function findLineStart(chars: PdfChar[], offset: number) {
    let index = Math.max(0, Math.min(offset, chars.length));
    while (index > 0) {
        if (chars[index - 1]?.lineBreakAfter) {
            break;
        }
        index -= 1;
    }
    return index;
}

function findLineEnd(chars: PdfChar[], offset: number) {
    let index = Math.max(0, Math.min(offset, chars.length));
    while (index < chars.length) {
        if (chars[index - 1]?.lineBreakAfter) {
            break;
        }
        index += 1;
    }
    return index;
}

function buildPdfContextFromChars(chars: PdfChar[], range: { start: number; end: number }, selectedText: string) {
    if (!chars.length) {
        return "";
    }

    const paragraphStart = findParagraphStart(chars, range.start);
    const paragraphEnd = findParagraphEnd(chars, range.end);
    const paragraphText = normalizeSelectionWhitespace(getPdfTextFromChars(chars.slice(paragraphStart, paragraphEnd)));
    const normalizedSelectedText = normalizeSelectionWhitespace(selectedText);

    if (paragraphText && paragraphText.length > normalizedSelectedText.length + 8 && paragraphText.includes(normalizedSelectedText)) {
        return paragraphText;
    }

    let lineStart = findLineStart(chars, range.start);
    let lineEnd = findLineEnd(chars, range.end);
    for (let i = 0; i < 2; i += 1) {
        lineStart = findLineStart(chars, Math.max(0, lineStart - 1));
        lineEnd = findLineEnd(chars, Math.min(chars.length, lineEnd + 1));
    }

    const lineText = normalizeSelectionWhitespace(getPdfTextFromChars(chars.slice(lineStart, lineEnd)));
    if (lineText && lineText.length > normalizedSelectedText.length && lineText.includes(normalizedSelectedText)) {
        return lineText;
    }

    return paragraphText || lineText || normalizedSelectedText;
}

async function extractPdfParagraphFromAnnotation(reader: any, annotation: any, selectedText: string) {
    const primaryPageIndex = annotation?.position?.pageIndex;
    if (!Number.isInteger(primaryPageIndex)) {
        return "";
    }

    const pdfPages = await getPdfPagesForAnnotation(reader, annotation);
    const pageChars = pdfPages?.[primaryPageIndex]?.chars as PdfChar[] | undefined;
    const rects = annotation?.position?.rects as number[][] | undefined;
    if (!pageChars?.length || !Array.isArray(rects) || !rects.length) {
        return "";
    }

    const selectionRange = extractPdfRangeByRects(pageChars, rects);
    if (!selectionRange) {
        return "";
    }

    return buildPdfContextFromChars(pageChars, selectionRange, selectedText);
}

function collectPdfTextSpans(root: ParentNode | null, selectionRect: DOMRect | null) {
    if (!root || typeof (root as ParentNode).querySelectorAll !== "function") {
        return [];
    }

    const seen = new Set<HTMLElement>();
    const targetY = selectionRect ? selectionRect.top + selectionRect.height / 2 : null;
    const maxVerticalDistance = selectionRect ? Math.max(selectionRect.height * 10, 240) : Number.POSITIVE_INFINITY;
    const spans: Array<{ text: string; top: number; left: number; height: number; centerY: number }> = [];

    [".textLayer span", "span[role=\"presentation\"]", ".page span"].forEach((selector) => {
        Array.from((root as ParentNode).querySelectorAll(selector)).forEach((candidate) => {
            const spanElement = candidate as HTMLElement | null;
            if (!spanElement || seen.has(spanElement)) {
                return;
            }
            seen.add(spanElement);

            const text = normalizeSelectionWhitespace(spanElement.textContent || "");
            if (!text) {
                return;
            }

            const rect = spanElement.getBoundingClientRect();
            if (!rect || rect.height <= 0 || rect.width <= 0) {
                return;
            }

            const centerY = rect.top + rect.height / 2;
            if (targetY !== null && Math.abs(centerY - targetY) > maxVerticalDistance) {
                return;
            }

            spans.push({
                text,
                top: rect.top,
                left: rect.left,
                height: rect.height,
                centerY,
            });
        });
    });

    return spans.sort((left, right) => {
        if (Math.abs(left.top - right.top) > 2) {
            return left.top - right.top;
        }
        return left.left - right.left;
    });
}

function buildPdfParagraphFromSpans(
    spans: Array<{ text: string; top: number; left: number; height: number; centerY: number }>,
    selectionRect: DOMRect | null,
    selectedText: string,
) {
    if (!spans.length) {
        return "";
    }

    const lines: Array<{ text: string; top: number; height: number; centerY: number }> = [];
    spans.forEach((span) => {
        const previousLine = lines[lines.length - 1];
        const tolerance = previousLine ? Math.max(previousLine.height * 0.45, 2) : 2;
        if (previousLine && Math.abs(span.top - previousLine.top) <= tolerance) {
            previousLine.text = mergePdfFragments([previousLine.text, span.text]);
            previousLine.height = Math.max(previousLine.height, span.height);
            previousLine.top = Math.min(previousLine.top, span.top);
            previousLine.centerY = previousLine.top + previousLine.height / 2;
            return;
        }

        lines.push({
            text: span.text,
            top: span.top,
            height: span.height,
            centerY: span.centerY,
        });
    });

    if (!lines.length) {
        return "";
    }

    const targetY = selectionRect ? selectionRect.top + selectionRect.height / 2 : lines[0].centerY;
    let selectedLineIndex = 0;
    let smallestDistance = Number.POSITIVE_INFINITY;
    lines.forEach((line, index) => {
        const distance = Math.abs(line.centerY - targetY);
        if (distance < smallestDistance) {
            smallestDistance = distance;
            selectedLineIndex = index;
        }
    });

    const gapThreshold = Math.max(lines[selectedLineIndex]?.height || 0, 12) * 1.7;
    let start = selectedLineIndex;
    let end = selectedLineIndex;

    while (start > 0 && selectedLineIndex - start < 3) {
        const gap = Math.abs(lines[start].top - lines[start - 1].top);
        if (gap > gapThreshold) {
            break;
        }
        start -= 1;
    }

    while (end < lines.length - 1 && end - selectedLineIndex < 3) {
        const gap = Math.abs(lines[end + 1].top - lines[end].top);
        if (gap > gapThreshold) {
            break;
        }
        end += 1;
    }

    const paragraph = normalizeSelectionWhitespace(lines.slice(start, end + 1).map((line) => line.text).join(" "));
    if (paragraph && (!selectedText || paragraph.includes(normalizeSelectionWhitespace(selectedText)))) {
        return paragraph;
    }

    return paragraph;
}

function extractPdfParagraph(selection: Selection | null, selectedText: string, doc?: Document) {
    const anchorElement = getSelectionAnchorElement(selection);
    const page = anchorElement?.closest?.(".page, [data-page-number]") as HTMLElement | null;
    const textLayer = (anchorElement?.closest?.(".textLayer") as HTMLElement | null)
        || (page?.querySelector?.(".textLayer") as HTMLElement | null);
    const selectionRect = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;

    const roots: ParentNode[] = [];
    [textLayer, page, doc || null].forEach((root) => {
        if (root && !roots.includes(root)) {
            roots.push(root);
        }
    });

    for (const root of roots) {
        const paragraph = buildPdfParagraphFromSpans(collectPdfTextSpans(root, selectionRect), selectionRect, selectedText);
        if (paragraph) {
            return paragraph;
        }
    }

    const pageText = normalizeSelectionWhitespace(page?.textContent || "");
    if (pageText && (!selectedText || pageText.includes(normalizeSelectionWhitespace(selectedText)))) {
        return pageText;
    }

    return "";
}

function extractSelectionText(eventType: string, event: any) {
    const { reader, doc, params } = event;

    try {
        const selection = getNativeSelection(event);
        const nativeText = selection?.toString?.()?.trim?.();
        if (nativeText) return nativeText;

        if (reader && typeof reader.getSelection === "function") {
            const readerText = reader.getSelection()?.toString()?.trim();
            if (readerText) return readerText;
        }

        if (eventType === "renderTextSelectionPopup") {
            const popupText = params?.annotation?.text?.toString()?.trim();
            if (popupText) return popupText;
        }

        const iframeSelection = reader?._iframeWindow?.getSelection?.()?.toString?.()?.trim?.();
        if (iframeSelection) return iframeSelection;

        const docSelection = doc?.getSelection?.()?.toString?.()?.trim?.();
        if (docSelection) return docSelection;
    } catch (error) {
        Zotero.debug("[Gemini] Error getting selection text: " + error);
    }

    return "";
}

async function extractSelectionParagraph(eventType: string, event: any, selectedText: string) {
    try {
        const pdfParagraphFromAnnotation = await extractPdfParagraphFromAnnotation(
            event?.reader,
            event?.params?.annotation,
            selectedText,
        );
        if (pdfParagraphFromAnnotation) {
            return pdfParagraphFromAnnotation;
        }

        const selection = getNativeSelection(event);
        const anchorElement = getSelectionAnchorElement(selection);
        const pdfParagraph = extractPdfParagraph(selection, selectedText, event?.doc);
        if (pdfParagraph) {
            return pdfParagraph;
        }

        const blockText = findNearestTextBlock(anchorElement, selectedText);
        if (blockText) {
            return blockText;
        }

        if (eventType === "renderTextSelectionPopup") {
            const popupText = event?.params?.annotation?.text?.toString?.()?.trim?.();
            if (popupText) {
                return popupText;
            }
        }
    } catch (error) {
        Zotero.debug("[Gemini] Error getting selection paragraph: " + error);
    }

    return selectedText;
}

async function extractSelectionContext(eventType: string, event: any): Promise<SelectionContext> {
    const text = extractSelectionText(eventType, event);
    const paragraph = text ? await extractSelectionParagraph(eventType, event, text) : "";
    return { text, paragraph };
}

async function buildNounExplainPromptForEvent(eventType: string, event: any, selectedText: string) {
    const context = await extractSelectionContext(eventType, event);
    return buildNounExplainPrompt(context.text || selectedText, context.paragraph || selectedText);
}

function attachViewMenuItem(win: _ZoteroTypes.MainWindow, sidebar: SidebarView) {
    const doc = win.document;
    const viewMenuPopup = doc.getElementById("menu_viewPopup");
    if (!viewMenuPopup || doc.getElementById("zotero-gemini-view-menu-item")) {
        return;
    }

    const menuItem = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "menuitem") as any;
    menuItem.id = "zotero-gemini-view-menu-item";
    menuItem.setAttribute("label", "打开 AI 侧边栏");
    menuItem.addEventListener("command", () => sidebar.toggle(), true);
    viewMenuPopup.appendChild(menuItem);
}

function attachShortcuts(win: _ZoteroTypes.MainWindow, sidebar: SidebarView) {
    const isEditableTarget = () => {
        const element = win.document.activeElement as Element | null;
        if (!element) return false;

        const localName = element.localName?.toLowerCase();
        if (localName === "input" || localName === "textarea" || localName === "textbox" || localName === "search-textbox" || localName === "editor") {
            return true;
        }

        if ((element as HTMLElement).isContentEditable) {
            return true;
        }

        return Boolean(element.closest?.('[contenteditable="true"], input, textarea, textbox, search-textbox, editor'));
    };

    const doc = win.document;
    const root = doc.documentElement;
    if (!root || doc.getElementById("zotero-gemini-keyset")) {
        return;
    }

    const commandSet = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "commandset") as any;
    commandSet.id = "zotero-gemini-commandset";

    const toggleCommand = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "command") as any;
    toggleCommand.id = "zotero-gemini-toggle-command";
    toggleCommand.addEventListener("command", (event: Event) => {
        if (isEditableTarget()) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        sidebar.toggle();
    }, true);
    commandSet.appendChild(toggleCommand);

    const attachPdfCommand = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "command") as any;
    attachPdfCommand.id = "zotero-gemini-attach-pdf-command";
    attachPdfCommand.addEventListener("command", (event: Event) => {
        if (isEditableTarget()) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        sidebar.toggle(true);
        void sidebar.attachActivePDF();
    }, true);
    commandSet.appendChild(attachPdfCommand);

    const cycleProviderCommand = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "command") as any;
    cycleProviderCommand.id = "zotero-gemini-cycle-provider-command";
    cycleProviderCommand.addEventListener("command", (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        sidebar.toggle(true);
        sidebar.cycleProvider(true);
    }, true);
    commandSet.appendChild(cycleProviderCommand);

    const keySet = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "keyset") as any;
    keySet.id = "zotero-gemini-keyset";

    const toggleShortcut = getShortcutConfig("toggle-sidebar");
    const attachPdfShortcut = getShortcutConfig("attach-pdf");

    const toggleKey = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "key") as any;
    toggleKey.id = "zotero-gemini-toggle-key";
    toggleKey.setAttribute("key", toggleShortcut.key);
    const toggleModifiers = getXULModifiers(toggleShortcut);
    if (toggleModifiers) {
        toggleKey.setAttribute("modifiers", toggleModifiers);
    }
    toggleKey.setAttribute("command", toggleCommand.id);
    keySet.appendChild(toggleKey);

    const attachPdfKey = doc.createElementNS("http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul", "key") as any;
    attachPdfKey.id = "zotero-gemini-attach-pdf-key";
    attachPdfKey.setAttribute("key", attachPdfShortcut.key);
    const attachPdfModifiers = getXULModifiers(attachPdfShortcut);
    if (attachPdfModifiers) {
        attachPdfKey.setAttribute("modifiers", attachPdfModifiers);
    }
    attachPdfKey.setAttribute("command", attachPdfCommand.id);
    keySet.appendChild(attachPdfKey);

    root.appendChild(commandSet);
    root.appendChild(keySet);

    const cycleProviderListener = (event: KeyboardEvent) => {
        const shortcut = getShortcutConfig("cycle-provider");
        if (!matchesShortcutEvent(win, event, shortcut)) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        cycleProviderCommand.doCommand?.();
    };

    win.addEventListener("keydown", cycleProviderListener, true);
    (win as any).__zoteroGeminiCycleProviderListener = cycleProviderListener;
}

function cleanupShortcuts(win: Window) {
    const cycleProviderListener = (win as any).__zoteroGeminiCycleProviderListener;
    if (cycleProviderListener) {
        win.removeEventListener("keydown", cycleProviderListener, true);
        delete (win as any).__zoteroGeminiCycleProviderListener;
    }

    win.document.getElementById("zotero-gemini-keyset")?.remove();
    win.document.getElementById("zotero-gemini-commandset")?.remove();
}

function cleanupWindow(win: Window) {
    win.document.getElementById("zotero-gemini-view-menu-item")?.remove();
    cleanupShortcuts(win);
}

function refreshAllShortcutBindings() {
    sidebarViews.forEach((sidebar, win) => {
        cleanupShortcuts(win);
        attachShortcuts(win as _ZoteroTypes.MainWindow, sidebar);
        sidebar.refreshShortcutConfig();
    });
}

function getPrefsService() {
    return (globalThis as any).Services?.prefs;
}

function registerShortcutPrefObserver() {
    const prefs = getPrefsService();
    if (!prefs || shortcutPrefObserver) {
        return;
    }

    shortcutPrefObserver = {
        observe(_subject, _topic, data) {
            if (!SHORTCUT_PREF_KEYS.includes(data as any)) {
                return;
            }
            refreshAllShortcutBindings();
        },
    };

    SHORTCUT_PREF_KEYS.forEach((prefKey) => {
        prefs.addObserver(prefKey, shortcutPrefObserver);
    });
}

function unregisterShortcutPrefObserver() {
    const prefs = getPrefsService();
    if (!prefs || !shortcutPrefObserver) {
        return;
    }

    SHORTCUT_PREF_KEYS.forEach((prefKey) => {
        try {
            prefs.removeObserver(prefKey, shortcutPrefObserver);
        } catch (error) {
            Zotero.debug("[Gemini] Failed to remove shortcut pref observer: " + error);
        }
    });

    shortcutPrefObserver = null;
}

function registerReaderListeners() {
    if (readerListenersRegistered) return;

    const readerExists = typeof Zotero.Reader !== "undefined";
    const hasRegister = readerExists && typeof Zotero.Reader.registerEventListener === "function";
    if (!hasRegister) return;

    const handleReaderEvent = (eventType: string, event: any) => {
        const selectedText = extractSelectionText(eventType, event);
        if (!selectedText) return;

        const targetWindow = getTargetWindow(event.reader, event.doc);
        if (!targetWindow) return;

        const nounExplainEnabled = getNounExplainerEnabled();
        const nounExplainEvent = {
            reader: event.reader,
            doc: event.doc,
            params: event.params,
        };

        if (eventType === "renderTextSelectionPopup") {
            const container = event.doc.createElement("div");
            container.style.display = "flex";
            container.style.flexDirection = "column";
            container.style.gap = "4px";
            container.style.marginTop = "4px";

            if (nounExplainEnabled) {
                const nounButton = event.doc.createElement("button");
                nounButton.textContent = "名词解释";
                nounButton.style.cssText = "padding:4px 8px;border:1px solid #ccc;border-radius:4px;cursor:pointer;font-size:12px;background:transparent;";
                nounButton.addEventListener("click", (clickEvent: MouseEvent) => {
                    clickEvent.preventDefault();
                    clickEvent.stopPropagation();
                    void (async () => {
                        const nounExplainPrompt = await buildNounExplainPromptForEvent(eventType, nounExplainEvent, selectedText);
                        if (!nounExplainPrompt) {
                            return;
                        }
                        await openPromptForWindow(targetWindow, nounExplainPrompt, "replace");
                    })();
                }, true);
                container.appendChild(nounButton);
            }

            const menuConfigs = getMenuConfigs();
            menuConfigs.forEach((config) => {
                const button = event.doc.createElement("button");
                button.textContent = config.label;
                button.style.cssText = "padding:4px 8px;border:1px solid #ccc;border-radius:4px;cursor:pointer;font-size:12px;background:transparent;";
                button.addEventListener("click", (clickEvent: MouseEvent) => {
                    clickEvent.preventDefault();
                    clickEvent.stopPropagation();
                    void openPromptForWindow(
                        targetWindow,
                        buildSelectionPrompt(config.prompt, selectedText),
                        config.insertionMode,
                    );
                }, true);
                container.appendChild(button);
            });

            event.append(container);
            return;
        }

        if (nounExplainEnabled) {
            event.append({
                label: "名词解释",
                onCommand: () => {
                    void (async () => {
                        const nounExplainPrompt = await buildNounExplainPromptForEvent(eventType, nounExplainEvent, selectedText);
                        if (!nounExplainPrompt) {
                            return;
                        }
                        await openPromptForWindow(targetWindow, nounExplainPrompt, "replace");
                    })();
                },
            });
        }

        getMenuConfigs().forEach((config) => {
            event.append({
                label: config.label,
                onCommand: () => {
                    void openPromptForWindow(
                        targetWindow,
                        buildSelectionPrompt(config.prompt, selectedText),
                        config.insertionMode,
                    );
                },
            });
        });
    };

    ["renderTextSelectionPopup", "createSelectorContextMenu", "createAnnotationContextMenu"].forEach((eventType) => {
        Zotero.Reader.registerEventListener(eventType as any, (event: any) => {
            void handleReaderEvent(eventType, event);
        }, PLUGIN_ID);
    });

    readerListenersRegistered = true;
}

async function onStartup() {
    await Zotero.uiReadyPromise;

    try {
        registerShortcutPrefObserver();

        if (typeof Zotero.PreferencePanes !== "undefined") {
            await Zotero.PreferencePanes.register({
                pluginID: PLUGIN_ID,
                src: "chrome://zoterogemini/content/preferences.xhtml",
                scripts: [
                    "chrome://zoterogemini/content/menu-config-defaults.js",
                    "chrome://zoterogemini/content/preferences.js",
                ],
                label: "Zotero AI Sider",
                image: "chrome://zoterogemini/content/icons/favicon@0.5x.png",
            });
        }

        for (const win of Zotero.getMainWindows()) {
            await initializeWindow(win);
        }

        try {
            (Zotero as any).ZoteroGemini.data.ztoolkit.UI.registerWindowLoadListener(async (win: any) => {
                await initializeWindow(win);
            });
        } catch (error) {
            Zotero.debug("[Gemini] Window load listener unavailable: " + error);
        }

        registerReaderListeners();
    } catch (error) {
        Zotero.debug("[Gemini] Error in onStartup: " + error);
    }
}

async function initializeWindow(win: _ZoteroTypes.MainWindow) {
    if (sidebarViews.has(win)) return;

    if (win.document.readyState !== "complete" && win.document.readyState !== "interactive") {
        await new Promise<void>((resolve) => {
            win.addEventListener("load", () => resolve(), { once: true });
        });
    }

    try {
        const sidebar = new SidebarView(win);
        await sidebar.init();
        sidebarViews.set(win, sidebar);
        attachViewMenuItem(win, sidebar);
        attachShortcuts(win, sidebar);
    } catch (error) {
        Zotero.debug("[Gemini] Error initializing window: " + error);
    }
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow) {
    await initializeWindow(win);
}

async function onMainWindowUnload(win: Window) {
    sidebarViews.get(win)?.remove();
    sidebarViews.delete(win);
    cleanupWindow(win);
}

function onShutdown() {
    unregisterShortcutPrefObserver();

    sidebarViews.forEach((view, win) => {
        view.remove();
        cleanupWindow(win);
    });
    sidebarViews.clear();

    try {
        (Zotero as any).ZoteroGemini.data.ztoolkit.unregisterAll();
    } catch (error) {
        Zotero.debug("[Gemini] ztoolkit cleanup skipped: " + error);
    }
}

export default {
    onStartup,
    onMainWindowLoad,
    onMainWindowUnload,
    onShutdown,
};

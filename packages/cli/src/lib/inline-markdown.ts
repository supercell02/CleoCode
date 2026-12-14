/**
 * Tiny, synchronous markdown for answer prose (no flash, unlike OpenTUI's
 * async <markdown>).
 *
 * Inline: **bold**, __bold__, ***bold italic***, *italic*, _italic_, `code`,
 * ~~strike~~, [label](url) (the url is shown after the label: a terminal has
 * no hidden hrefs), ![alt](src), <https://autolinks>, bare https:// urls and
 * backslash escapes.
 * Lines: # headings, - / * / + / 1. lists, - [ ] task lists, > quotes (nested,
 * with lists inside), rules.
 * Blocks (`parseMarkdownBlocks`): GFM tables, setext headings, <br> breaks.
 */

export type InlineSpan = {
    text: string;
    bold?: boolean;
    italic?: boolean;
    code?: boolean;
    strike?: boolean;
    link?: boolean;
    /** Secondary text: a link's url, an image marker. */
    dim?: boolean;
};

export type MarkdownLine =
    | { kind: "heading"; level: number; spans: InlineSpan[] }
    | { kind: "bullet"; marker: string; indent: number; task?: "todo" | "done"; spans: InlineSpan[] }
    | { kind: "quote"; depth: number; inner: Exclude<MarkdownLine, { kind: "quote" }> }
    | { kind: "rule" }
    | { kind: "text"; spans: InlineSpan[] };

export type TableAlign = "left" | "center" | "right";

export type MarkdownTable = {
    header: InlineSpan[][];
    align: TableAlign[];
    rows: InlineSpan[][][];
};

export type MarkdownBlock =
    | { kind: "line"; line: MarkdownLine }
    | { kind: "table"; table: MarkdownTable };

type Style = Omit<InlineSpan, "text">;

/** Bare urls end before trailing punctuation: "see https://x.dev." */
const BARE_URL = "https?:\\/\\/[^\\s<>()]*[^\\s<>().,;:!?'\"*_~]";

const INLINE = new RegExp(
    [
        "(`+)([^`]+?)\\1", // 1,2 code
        "\\\\([!-/:-@[-`{-~])", // 3 escaped punctuation
        "\\*\\*\\*(?!\\s)(.+?)(?<!\\s)\\*\\*\\*", // 4 bold italic
        "\\*\\*(?!\\s)(.+?)(?<!\\s)\\*\\*", // 5 bold
        "__(?!\\s)(.+?)(?<!\\s)__", // 6 bold
        "~~(?!\\s)(.+?)(?<!\\s)~~", // 7 strike
        "(?<![\\w*\\\\])\\*(?![\\s*])(.+?)(?<![\\s*\\\\])\\*(?![\\w*])", // 8 italic
        "(?<![\\w_\\\\])_(?![\\s_])(.+?)(?<![\\s_\\\\])_(?![\\w_])", // 9 italic (not snake_case)
        "!\\[([^\\]]*)\\]\\(([^)\\s]+)(?:\\s+\"[^\"]*\")?\\)", // 10,11 image
        "\\[([^\\]]+)\\]\\(([^)\\s]+)(?:\\s+\"[^\"]*\")?\\)", // 12,13 link
        "<((?:https?|mailto):[^>\\s]+)>", // 14 autolink
        `(${BARE_URL})`, // 15 bare url
    ].join("|"),
);

export function parseInline(text: string, style: Style = {}): InlineSpan[] {
    const spans: InlineSpan[] = [];
    const push = (span: InlineSpan) => {
        // Merge plain neighbours of the same style (escapes split text otherwise).
        const last = spans.at(-1);
        if (last && sameStyle(last, span)) last.text += span.text;
        else spans.push(span);
    };
    let rest = text;
    while (rest.length > 0) {
        const match = INLINE.exec(rest);
        if (!match) {
            push({ ...style, text: rest });
            break;
        }
        if (match.index > 0) push({ ...style, text: rest.slice(0, match.index) });
        const [, , code, escaped, boldItalic, bold1, bold2, strike, italic1, italic2, alt, src, label, url, autolink, bare] = match;
        if (code !== undefined) push({ ...style, code: true, text: code });
        else if (escaped !== undefined) push({ ...style, text: escaped });
        else if (boldItalic !== undefined) parseInline(boldItalic, { ...style, bold: true, italic: true }).forEach(push);
        else if (bold1 !== undefined || bold2 !== undefined) parseInline((bold1 ?? bold2)!, { ...style, bold: true }).forEach(push);
        else if (strike !== undefined) parseInline(strike, { ...style, strike: true }).forEach(push);
        else if (italic1 !== undefined || italic2 !== undefined) parseInline((italic1 ?? italic2)!, { ...style, italic: true }).forEach(push);
        else if (src !== undefined) {
            push({ ...style, dim: true, text: "image: " });
            if (alt) push({ ...style, text: alt });
            push({ ...style, dim: true, text: alt ? ` (${src})` : src });
        } else if (label !== undefined) {
            const labelSpans = parseInline(label, { ...style, link: true });
            labelSpans.forEach(push);
            const labelText = labelSpans.map((s) => s.text).join("");
            const shownUrl = url!.replace(/^mailto:/, "");
            if (labelText !== url && labelText !== shownUrl) push({ ...style, dim: true, text: ` (${url})` });
        } else if (autolink !== undefined) push({ ...style, link: true, text: autolink.replace(/^mailto:/, "") });
        else if (bare !== undefined) push({ ...style, link: true, text: bare });
        rest = rest.slice(match.index + match[0].length);
    }
    return spans;
}

function sameStyle(a: InlineSpan, b: InlineSpan): boolean {
    return (
        !a.code && !b.code &&
        !!a.bold === !!b.bold &&
        !!a.italic === !!b.italic &&
        !!a.strike === !!b.strike &&
        !!a.link === !!b.link &&
        !!a.dim === !!b.dim
    );
}

export function parseMarkdownLine(line: string): MarkdownLine {
    const quote = /^ {0,3}>\s?(.*)$/.exec(line);
    if (quote) {
        const inner = parseMarkdownLine(quote[1]!);
        return inner.kind === "quote"
            ? { kind: "quote", depth: inner.depth + 1, inner: inner.inner }
            : { kind: "quote", depth: 1, inner };
    }
    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) return { kind: "heading", level: heading[1]!.length, spans: parseInline(heading[2]!) };
    if (/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) return { kind: "rule" };
    const bullet = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
        const indent = Math.floor(bullet[1]!.replace(/\t/g, "  ").length / 2);
        const ordered = /\d/.test(bullet[2]!);
        const task = ordered ? null : /^\[([ xX])\]\s+(.*)$/.exec(bullet[3]!);
        if (task) {
            const done = task[1] !== " ";
            return { kind: "bullet", marker: done ? "[✓]" : "[ ]", indent, task: done ? "done" : "todo", spans: parseInline(task[2]!) };
        }
        return { kind: "bullet", marker: ordered ? bullet[2]! : "•", indent, spans: parseInline(bullet[3]!) };
    }
    return { kind: "text", spans: parseInline(line) };
}

// ---- blocks: tables, setext headings, <br> ----------------------------------

const BR = /<br\s*\/?>/gi;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/** Cells of a table row; `|` inside `code` or escaped as `\|` stays in the cell. */
export function splitTableRow(line: string): string[] {
    let row = line.trim();
    if (row.startsWith("|")) row = row.slice(1);
    if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
    const cells: string[] = [];
    let cell = "";
    let ticks = 0;
    for (let i = 0; i < row.length; i++) {
        const ch = row[i]!;
        if (ch === "\\" && row[i + 1] === "|") {
            cell += "|";
            i++;
        } else if (ch === "`") {
            let run = 0;
            while (row[i + run] === "`") run++;
            ticks = ticks === 0 ? run : ticks === run ? 0 : ticks;
            cell += "`".repeat(run);
            i += run - 1;
        } else if (ch === "|" && ticks === 0) {
            cells.push(cell.trim());
            cell = "";
        } else {
            cell += ch;
        }
    }
    cells.push(cell.trim());
    return cells;
}

function isTableStart(header: string, separator: string | undefined): boolean {
    if (separator === undefined || !header.includes("|") || !TABLE_SEPARATOR.test(separator)) return false;
    // "a | b" with a separator of one column is still a table, but a lone
    // "---" under text is a setext heading / rule, not a table.
    return separator.includes("|") || splitTableRow(header).length === 1;
}

function parseAlign(cell: string): TableAlign {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    return left && right ? "center" : right ? "right" : "left";
}

function parseTable(lines: string[]): MarkdownTable {
    const header = splitTableRow(lines[0]!);
    const align = splitTableRow(lines[1]!).map(parseAlign);
    const columns = header.length;
    const cell = (text: string) => parseInline(text.replace(BR, "\n"));
    const fit = (cells: string[]) => Array.from({ length: columns }, (_, i) => cell(cells[i] ?? ""));
    return {
        header: header.map(cell),
        align: Array.from({ length: columns }, (_, i) => align[i] ?? "left"),
        rows: lines.slice(2).map((line) => fit(splitTableRow(line))),
    };
}

function isPlainText(line: string): boolean {
    return line.trim() !== "" && parseMarkdownLine(line).kind === "text";
}

export function parseMarkdownBlocks(text: string): MarkdownBlock[] {
    const lines = text.split(/\r?\n/);
    const blocks: MarkdownBlock[] = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (isTableStart(line, lines[i + 1])) {
            let end = i + 2;
            while (end < lines.length && lines[end]!.includes("|") && lines[end]!.trim() !== "") end++;
            // <br> inside a cell is a line break within that cell (parseTable).
            blocks.push({ kind: "table", table: parseTable(lines.slice(i, end)) });
            i = end - 1;
            continue;
        }
        const next = lines[i + 1];
        if (next !== undefined && isPlainText(line) && /^ {0,3}(=+|-+)\s*$/.test(next)) {
            blocks.push({ kind: "line", line: { kind: "heading", level: next.trim().startsWith("=") ? 1 : 2, spans: parseInline(line.trim()) } });
            i++;
            continue;
        }
        for (const part of line.split(BR)) blocks.push({ kind: "line", line: parseMarkdownLine(part) });
    }
    return blocks;
}

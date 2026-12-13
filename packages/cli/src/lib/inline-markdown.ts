/**
 * Tiny, synchronous markdown for answer prose (no flash, unlike OpenTUI's
 * async <markdown>): **bold**, __bold__, *italic*, _italic_, `code`,
 * ~~strike~~, [label](url), plus line-level # headings, - / * / 1. lists
 * and > quotes.
 */

export type InlineSpan = {
    text: string;
    bold?: boolean;
    italic?: boolean;
    code?: boolean;
    strike?: boolean;
    link?: boolean;
};

export type MarkdownLine =
    | { kind: "heading"; level: number; spans: InlineSpan[] }
    | { kind: "bullet"; marker: string; indent: number; spans: InlineSpan[] }
    | { kind: "quote"; spans: InlineSpan[] }
    | { kind: "rule" }
    | { kind: "text"; spans: InlineSpan[] };

type Style = Omit<InlineSpan, "text">;

const INLINE = new RegExp(
    [
        "(`+)([^`]+?)\\1", // 1,2 code
        "\\*\\*(?!\\s)(.+?)(?<!\\s)\\*\\*", // 3 bold
        "__(?!\\s)(.+?)(?<!\\s)__", // 4 bold
        "~~(?!\\s)(.+?)(?<!\\s)~~", // 5 strike
        "(?<![\\w*])\\*(?![\\s*])(.+?)(?<![\\s*])\\*(?![\\w*])", // 6 italic
        "(?<![\\w_])_(?![\\s_])(.+?)(?<![\\s_])_(?![\\w_])", // 7 italic (not snake_case)
        "\\[([^\\]]+)\\]\\(([^)\\s]+)\\)", // 8,9 link
    ].join("|"),
);

export function parseInline(text: string, style: Style = {}): InlineSpan[] {
    const spans: InlineSpan[] = [];
    let rest = text;
    while (rest.length > 0) {
        const match = INLINE.exec(rest);
        if (!match) {
            spans.push({ ...style, text: rest });
            break;
        }
        if (match.index > 0) spans.push({ ...style, text: rest.slice(0, match.index) });
        const [, , code, bold1, bold2, strike, italic1, italic2, label] = match;
        if (code !== undefined) spans.push({ ...style, code: true, text: code });
        else if (bold1 !== undefined || bold2 !== undefined) spans.push(...parseInline((bold1 ?? bold2)!, { ...style, bold: true }));
        else if (strike !== undefined) spans.push(...parseInline(strike, { ...style, strike: true }));
        else if (italic1 !== undefined || italic2 !== undefined) spans.push(...parseInline((italic1 ?? italic2)!, { ...style, italic: true }));
        else if (label !== undefined) spans.push(...parseInline(label, { ...style, link: true }));
        rest = rest.slice(match.index + match[0].length);
    }
    return spans;
}

export function parseMarkdownLine(line: string): MarkdownLine {
    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) return { kind: "heading", level: heading[1]!.length, spans: parseInline(heading[2]!) };
    if (/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) return { kind: "rule" };
    const bullet = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
        const marker = /\d/.test(bullet[2]!) ? bullet[2]! : "•";
        return { kind: "bullet", marker, indent: Math.floor(bullet[1]!.replace(/\t/g, "  ").length / 2), spans: parseInline(bullet[3]!) };
    }
    const quote = /^ {0,3}>\s?(.*)$/.exec(line);
    if (quote) return { kind: "quote", spans: parseInline(quote[1]!) };
    return { kind: "text", spans: parseInline(line) };
}

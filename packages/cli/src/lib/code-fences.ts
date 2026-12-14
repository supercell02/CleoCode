/**
 * Splits an answer into prose and fenced code blocks (``` or ~~~).
 * An unclosed fence (still streaming) runs to the end as an open code block.
 * A fence may be indented (a code block inside a list item): that indent is
 * removed from the code lines.
 */
export type AnswerSegment =
    | { kind: "text"; text: string }
    | { kind: "code"; code: string; lang: string; closed: boolean };

const FENCE = /^([ \t]*)(`{3,}|~{3,})\s*([^\s`]*)[^\n]*$/;

export function splitCodeFences(text: string): AnswerSegment[] {
    const segments: AnswerSegment[] = [];
    const lines = text.split(/\r?\n/);
    let prose: string[] = [];
    let code: string[] | null = null;
    let fence = "";
    let lang = "";
    let indent = "";

    const flushProse = () => {
        const joined = prose.join("\n").replace(/^\n+|\s+$/g, "");
        if (joined) segments.push({ kind: "text", text: joined });
        prose = [];
    };

    for (const line of lines) {
        if (code === null) {
            const open = FENCE.exec(line);
            if (open) {
                flushProse();
                code = [];
                indent = open[1]!;
                fence = open[2]!;
                lang = open[3] ?? "";
            } else {
                prose.push(line);
            }
            continue;
        }
        const trimmed = line.trim();
        if (trimmed.startsWith(fence[0]!.repeat(fence.length)) && /^(`+|~+)$/.test(trimmed)) {
            segments.push({ kind: "code", code: code.join("\n"), lang, closed: true });
            code = null;
        } else {
            code.push(line.startsWith(indent) ? line.slice(indent.length) : line.trimStart());
        }
    }
    if (code !== null) segments.push({ kind: "code", code: code.join("\n"), lang, closed: false });
    else flushProse();
    return segments;
}

/** Fence language → tree-sitter filetype (bundled: TypeScript, JavaScript, Markdown). */
export function fenceFiletype(lang: string): string | undefined {
    const key = lang.toLowerCase();
    if (["ts", "typescript", "tsx", "mts", "cts"].includes(key)) return "typescript";
    if (["js", "javascript", "jsx", "mjs", "cjs", "json", "jsonc"].includes(key)) return "javascript";
    if (["md", "markdown"].includes(key)) return "markdown";
    return key || undefined;
}

/**
 * Lays out a markdown table as terminal lines of styled spans:
 *
 *   Name    │ Tools     │ Asks
 *   ────────┼───────────┼─────
 *   Build   │ full      │ yes
 *
 * Columns get their natural width; when the table is wider than `maxWidth`
 * the widest columns shrink (fair share) and their cells word-wrap, keeping
 * inline styles. A thin rule separates rows once any row wraps.
 */
import type { InlineSpan, MarkdownTable, TableAlign } from "./inline-markdown";

const GAP = " │ ";
const MIN_COLUMN = 4;

export function textWidth(text: string): number {
    return Bun.stringWidth(text);
}

type Line = InlineSpan[];

function lineWidth(line: Line): number {
    return line.reduce((sum, span) => sum + textWidth(span.text), 0);
}

/** Splits spans at "\n" (from <br>) into lines. */
function hardLines(spans: InlineSpan[]): Line[] {
    const lines: Line[] = [[]];
    for (const span of spans) {
        span.text.split("\n").forEach((part, i) => {
            if (i > 0) lines.push([]);
            if (part) lines.at(-1)!.push({ ...span, text: part });
        });
    }
    return lines;
}

function naturalWidth(spans: InlineSpan[]): number {
    return Math.max(0, ...hardLines(spans).map(lineWidth));
}

/** Greedy word wrap of styled spans; words longer than `width` are split. */
export function wrapSpans(spans: InlineSpan[], width: number): Line[] {
    const out: Line[] = [];
    for (const hard of hardLines(spans)) {
        // Tokens: words and the spaces between them, each keeping its style.
        const tokens: InlineSpan[] = [];
        for (const span of hard) {
            for (const piece of span.text.split(/(\s+)/)) if (piece) tokens.push({ ...span, text: piece });
        }
        let line: Line = [];
        let used = 0;
        const flush = () => {
            while (line.length && /^\s+$/.test(line.at(-1)!.text)) line.pop();
            out.push(line);
            line = [];
            used = 0;
        };
        for (const token of tokens) {
            const isSpace = /^\s+$/.test(token.text);
            if (isSpace) {
                if (used === 0) continue;
                if (used + 1 > width) flush();
                else {
                    line.push({ ...token, text: " " });
                    used += 1;
                }
                continue;
            }
            let rest = token.text;
            while (rest) {
                const w = textWidth(rest);
                if (used + w <= width) {
                    line.push({ ...token, text: rest });
                    used += w;
                    break;
                }
                if (used > 0 && w <= width) {
                    flush();
                    continue;
                }
                // Word longer than the column: take as many characters as fit.
                let take = "";
                for (const ch of rest) {
                    if (used + textWidth(take + ch) > width) break;
                    take += ch;
                }
                if (!take) {
                    flush();
                    continue;
                }
                line.push({ ...token, text: take });
                used += textWidth(take);
                rest = rest.slice(take.length);
                if (rest) flush();
            }
        }
        flush();
    }
    return out.length ? out : [[]];
}

/** Column widths: natural if they fit, else fair share of what is left. */
export function columnWidths(natural: number[], maxWidth: number): number[] {
    const columns = natural.length;
    const available = maxWidth - GAP.length * (columns - 1);
    const total = natural.reduce((a, b) => a + b, 0);
    if (total <= available) return natural;
    const widths = new Array<number>(columns).fill(0);
    let open = natural.map((_, i) => i);
    let left = Math.max(available, MIN_COLUMN * columns);
    // Columns narrower than their share keep their width; the rest split what remains.
    for (;;) {
        const share = Math.floor(left / open.length);
        const small = open.filter((i) => natural[i]! <= share);
        if (small.length === 0) {
            open.forEach((i, k) => (widths[i] = Math.max(MIN_COLUMN, share + (k < left - share * open.length ? 1 : 0))));
            return widths;
        }
        for (const i of small) {
            widths[i] = natural[i]!;
            left -= widths[i]!;
        }
        open = open.filter((i) => !small.includes(i));
        if (open.length === 0) return widths;
    }
}

function pad(line: Line, width: number, align: TableAlign): Line {
    const space = Math.max(0, width - lineWidth(line));
    const before = align === "right" ? space : align === "center" ? Math.floor(space / 2) : 0;
    const after = space - before;
    return [
        ...(before ? [{ text: " ".repeat(before) }] : []),
        ...line,
        ...(after ? [{ text: " ".repeat(after) }] : []),
    ];
}

export function layoutTable(table: MarkdownTable, maxWidth: number): Line[] {
    const columns = table.header.length;
    const natural = Array.from({ length: columns }, (_, i) =>
        Math.max(3, naturalWidth(table.header[i]!), ...table.rows.map((row) => naturalWidth(row[i] ?? []))),
    );
    const widths = columnWidths(natural, maxWidth);

    const renderRow = (cells: InlineSpan[][], header: boolean): Line[] => {
        const wrapped = cells.map((cell, i) =>
            wrapSpans(header ? cell.map((s) => ({ ...s, bold: true })) : cell, widths[i]!),
        );
        const height = Math.max(...wrapped.map((w) => w.length));
        const lines: Line[] = [];
        for (let r = 0; r < height; r++) {
            const line: Line = [];
            wrapped.forEach((cellLines, i) => {
                if (i > 0) line.push({ text: GAP, dim: true });
                const isLast = i === columns - 1;
                const content = cellLines[r] ?? [];
                // No trailing padding on the last column (keeps copied text clean).
                line.push(...(isLast && table.align[i] === "left" ? content : pad(content, widths[i]!, table.align[i]!)));
            });
            lines.push(line);
        }
        return lines;
    };

    const rule = (): Line => [{ text: widths.map((w) => "─".repeat(w)).join("─┼─"), dim: true }];
    const body = table.rows.map((row) => renderRow(row, false));
    const anyWrapped = body.some((lines) => lines.length > 1);

    const out: Line[] = [...renderRow(table.header, true), rule()];
    body.forEach((lines, i) => {
        if (anyWrapped && i > 0) out.push(rule());
        out.push(...lines);
    });
    return out;
}

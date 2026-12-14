import { describe, expect, test } from "bun:test";
import { parseInline, parseMarkdownBlocks, parseMarkdownLine, splitTableRow } from "./inline-markdown";

describe("parseInline", () => {
    test("bold, italic, code, strike, links", () => {
        expect(parseInline("a **b** c")).toEqual([{ text: "a " }, { text: "b", bold: true }, { text: " c" }]);
        expect(parseInline("*it* and _it_")).toEqual([{ text: "it", italic: true }, { text: " and " }, { text: "it", italic: true }]);
        expect(parseInline("run `bun **x**`")).toEqual([{ text: "run " }, { text: "bun **x**", code: true }]);
        expect(parseInline("~~old~~")).toEqual([{ text: "old", strike: true }]);
        expect(parseInline("see [docs](https://x.dev)")).toEqual([
            { text: "see " },
            { text: "docs", link: true },
            { text: " (https://x.dev)", dim: true },
        ]);
    });

    test("nested: italic or code inside bold", () => {
        expect(parseInline("**a *b* `c`**")).toEqual([
            { text: "a ", bold: true },
            { text: "b", bold: true, italic: true },
            { text: " ", bold: true },
            { text: "c", bold: true, code: true },
        ]);
    });

    test("leaves snake_case, lone stars and 2 * 3 alone", () => {
        expect(parseInline("my_var_name")).toEqual([{ text: "my_var_name" }]);
        expect(parseInline("2 * 3 * 4")).toEqual([{ text: "2 * 3 * 4" }]);
        expect(parseInline("**unclosed")).toEqual([{ text: "**unclosed" }]);
    });
});

describe("parseMarkdownLine", () => {
    test("headings, bullets, numbered, quotes, rules", () => {
        expect(parseMarkdownLine("## Project **Overview**")).toEqual({
            kind: "heading", level: 2, spans: [{ text: "Project " }, { text: "Overview", bold: true }],
        });
        expect(parseMarkdownLine("- item")).toEqual({ kind: "bullet", marker: "•", indent: 0, spans: [{ text: "item" }] });
        expect(parseMarkdownLine("    * deep")).toMatchObject({ kind: "bullet", indent: 2 });
        expect(parseMarkdownLine("2. second")).toMatchObject({ kind: "bullet", marker: "2." });
        expect(parseMarkdownLine("> note")).toEqual({ kind: "quote", depth: 1, inner: { kind: "text", spans: [{ text: "note" }] } });
        expect(parseMarkdownLine("---")).toEqual({ kind: "rule" });
        expect(parseMarkdownLine("**Name:** demo")).toEqual({
            kind: "text", spans: [{ text: "Name:", bold: true }, { text: " demo" }],
        });
    });
});

describe("more inline markdown", () => {
    test("links keep their url visible; a url as its own label is not repeated", () => {
        expect(parseInline("[https://x.dev](https://x.dev)")).toEqual([{ text: "https://x.dev", link: true }]);
        expect(parseInline("<https://x.dev>")).toEqual([{ text: "https://x.dev", link: true }]);
        expect(parseInline("open http://localhost:3000.")).toEqual([
            { text: "open " },
            { text: "http://localhost:3000", link: true },
            { text: "." },
        ]);
    });

    test("images show their alt text and source", () => {
        expect(parseInline("![logo](a.png)")).toEqual([
            { text: "image: ", dim: true },
            { text: "logo" },
            { text: " (a.png)", dim: true },
        ]);
    });

    test("***bold italic*** and backslash escapes", () => {
        expect(parseInline("***both***")).toEqual([{ text: "both", bold: true, italic: true }]);
        expect(parseInline("\\*not italic\\*")).toEqual([{ text: "*not italic*" }]);
        expect(parseInline("a \\| b")).toEqual([{ text: "a | b" }]);
    });
});

describe("more markdown lines", () => {
    test("task lists", () => {
        expect(parseMarkdownLine("- [ ] todo")).toMatchObject({ kind: "bullet", task: "todo", marker: "[ ]", spans: [{ text: "todo" }] });
        expect(parseMarkdownLine("  * [x] done")).toMatchObject({ kind: "bullet", task: "done", marker: "[✓]", indent: 1 });
    });

    test("nested quotes and lists inside quotes", () => {
        expect(parseMarkdownLine("> > deep")).toEqual({ kind: "quote", depth: 2, inner: { kind: "text", spans: [{ text: "deep" }] } });
        expect(parseMarkdownLine("> - item")).toMatchObject({ kind: "quote", depth: 1, inner: { kind: "bullet", marker: "•" } });
    });
});

describe("parseMarkdownBlocks", () => {
    test("GFM table with alignment, inline styles and <br> in a cell", () => {
        const blocks = parseMarkdownBlocks(["| Mode | Tools |", "|:-----|------:|", "| **Build** | full<br>tools |", "| Plan |"].join("\n"));
        expect(blocks).toHaveLength(1);
        const table = (blocks[0] as Extract<(typeof blocks)[number], { kind: "table" }>).table;
        expect(table.align).toEqual(["left", "right"]);
        expect(table.header).toEqual([[{ text: "Mode" }], [{ text: "Tools" }]]);
        expect(table.rows[0]).toEqual([[{ text: "Build", bold: true }], [{ text: "full\ntools" }]]);
        expect(table.rows[1]).toEqual([[{ text: "Plan" }], []]); // short rows padded
    });

    test("pipes inside code or escaped stay in the cell", () => {
        expect(splitTableRow("| `a | b` | c \\| d |")).toEqual(["`a | b`", "c | d"]);
    });

    test("text then blank line then pipes is not a table without a separator row", () => {
        expect(parseMarkdownBlocks("a | b\nc | d").every((b) => b.kind === "line")).toBe(true);
    });

    test("setext headings, <br> outside tables, and a rule after a blank line", () => {
        expect(parseMarkdownBlocks("Title\n=====")).toEqual([{ kind: "line", line: { kind: "heading", level: 1, spans: [{ text: "Title" }] } }]);
        expect(parseMarkdownBlocks("Sub\n---")[0]).toEqual({ kind: "line", line: { kind: "heading", level: 2, spans: [{ text: "Sub" }] } });
        expect(parseMarkdownBlocks("a\n\n---")[2]).toEqual({ kind: "line", line: { kind: "rule" } });
        expect(parseMarkdownBlocks("one<br>two")).toHaveLength(2);
    });
});

import { describe, expect, test } from "bun:test";
import { parseInline, parseMarkdownLine } from "./inline-markdown";

describe("parseInline", () => {
    test("bold, italic, code, strike, links", () => {
        expect(parseInline("a **b** c")).toEqual([{ text: "a " }, { text: "b", bold: true }, { text: " c" }]);
        expect(parseInline("*it* and _it_")).toEqual([{ text: "it", italic: true }, { text: " and " }, { text: "it", italic: true }]);
        expect(parseInline("run `bun **x**`")).toEqual([{ text: "run " }, { text: "bun **x**", code: true }]);
        expect(parseInline("~~old~~")).toEqual([{ text: "old", strike: true }]);
        expect(parseInline("see [docs](https://x.dev)")).toEqual([{ text: "see " }, { text: "docs", link: true }]);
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
        expect(parseMarkdownLine("> note")).toEqual({ kind: "quote", spans: [{ text: "note" }] });
        expect(parseMarkdownLine("---")).toEqual({ kind: "rule" });
        expect(parseMarkdownLine("**Name:** demo")).toEqual({
            kind: "text", spans: [{ text: "Name:", bold: true }, { text: " demo" }],
        });
    });
});

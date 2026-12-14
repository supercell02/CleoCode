import { describe, expect, test } from "bun:test";
import { parseMarkdownBlocks, type MarkdownTable } from "./inline-markdown";
import { columnWidths, layoutTable, textWidth, wrapSpans } from "./markdown-table";

function table(markdown: string): MarkdownTable {
    const block = parseMarkdownBlocks(markdown)[0]!;
    if (block.kind !== "table") throw new Error("not a table");
    return block.table;
}

const plain = (lines: { text: string }[][]) => lines.map((line) => line.map((s) => s.text).join(""));

describe("layoutTable", () => {
    test("aligned columns, bold header, rule under it", () => {
        const lines = layoutTable(table("| Mode | Tools |\n|---|--:|\n| Build | full |\n| Plan | read-only |"), 80);
        expect(plain(lines)).toEqual([
            "Mode  │     Tools",
            "──────┼──────────",
            "Build │      full",
            "Plan  │ read-only",
        ]);
        expect(lines[0]!.filter((s) => s.text.trim() && s.text !== " │ ").every((s) => s.bold)).toBe(true);
    });

    test("too wide: shrinks the wide column, wraps it, and separates rows", () => {
        const md = "| Key | Description |\n|---|---|\n| a | " + "word ".repeat(12).trim() + " |\n| b | short |";
        const lines = plain(layoutTable(table(md), 30));
        for (const line of lines) expect(textWidth(line)).toBeLessThanOrEqual(30);
        expect(lines.filter((l) => l.startsWith("a ") || l.startsWith("  ")).length).toBeGreaterThan(1);
        expect(lines.filter((l) => l.includes("┼")).length).toBe(2); // header rule + row rule
    });

    test("<br> in a cell is a line break", () => {
        expect(plain(layoutTable(table("| a | b |\n|---|---|\n| x<br>y | z |"), 80))).toEqual([
            "a   │ b",
            "────┼────",
            "x   │ z",
            "y   │ ",
        ]);
    });
});

describe("wrapSpans / columnWidths", () => {
    test("keeps styles across wrapped words; splits words longer than the column", () => {
        const lines = wrapSpans([{ text: "make " }, { text: "this bold", bold: true }], 9);
        expect(lines).toEqual([[{ text: "make" }, { text: " " }, { text: "this", bold: true }], [{ text: "bold", bold: true }]]);
        expect(plain(wrapSpans([{ text: "abcdefghij" }], 4))).toEqual(["abcd", "efgh", "ij"]);
    });

    test("narrow columns keep their width; wide ones share the rest", () => {
        expect(columnWidths([5, 10], 80)).toEqual([5, 10]);
        expect(columnWidths([3, 50, 50], 40)).toEqual([3, 16, 15]);
    });

    test("wide characters count double", () => {
        expect(textWidth("日本")).toBe(4);
    });
});

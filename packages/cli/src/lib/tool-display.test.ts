import { describe, expect, test } from "bun:test";
import { formatToolName, summarizeToolCall } from "./tool-display";

describe("summarizeToolCall (opencode-style one-liners)", () => {
    test("each CleoCode tool", () => {
        expect(summarizeToolCall("readFile", { path: "src/index.ts" })).toEqual({ icon: "→", title: "Read", detail: "src/index.ts" });
        expect(summarizeToolCall("listDirectory", { path: "" }).detail).toBe(".");
        expect(summarizeToolCall("grep", { pattern: "TODO", path: "src", include: "*.ts" }).detail).toBe('"TODO" in src (*.ts)');
        expect(summarizeToolCall("glob", { pattern: "**/*.tsx", path: "." }).detail).toBe('"**/*.tsx"');
        expect(summarizeToolCall("editFile", { path: "a.ts", oldString: "x", newString: "y" })).toEqual({ icon: "←", title: "Edit", detail: "a.ts" });
        expect(summarizeToolCall("bash", { command: "bun test", description: "Run tests" })).toEqual({
            icon: "$", title: "", detail: "bun test", note: "Run tests",
        });
    });

    test("skill loads show the skill name", () => {
        expect(summarizeToolCall("skill", { name: "pdf" })).toEqual({ icon: "✦", title: "Skill", detail: "pdf" });
    });

    test("git (Review mode) reads like the command", () => {
        expect(summarizeToolCall("git", { subcommand: "diff", args: ["--stat", "HEAD~1"] })).toEqual({
            icon: "$",
            title: "",
            detail: "git diff --stat HEAD~1",
        });
    });

    test("never prints [object Object]; long or multi-line values are clipped to one line", () => {
        const s = summarizeToolCall("bash", { command: "echo a\necho b" });
        expect(s.detail).toBe("echo a…");
        expect(summarizeToolCall("bash", { command: "x".repeat(300) }).detail.length).toBe(120);
        const other = summarizeToolCall("fetch_url", { url: "https://x.dev", options: { a: 1 } });
        expect(other).toEqual({ icon: "⚙", title: "Fetch Url", detail: "url=https://x.dev" });
        expect(summarizeToolCall("readFile", undefined).detail).toBe("");
    });

    test("formatToolName", () => {
        expect(formatToolName("listDirectory")).toBe("List Directory");
    });
});

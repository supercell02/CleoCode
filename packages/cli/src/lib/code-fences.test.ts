import { describe, expect, test } from "bun:test";
import { fenceFiletype, splitCodeFences } from "./code-fences";

describe("splitCodeFences", () => {
    test("prose and closed blocks, language kept", () => {
        expect(splitCodeFences("Intro:\n\n```ts\nconst a = 1;\n```\n\nAfter.")).toEqual([
            { kind: "text", text: "Intro:" },
            { kind: "code", code: "const a = 1;", lang: "ts", closed: true },
            { kind: "text", text: "After." },
        ]);
    });

    test("unclosed fence while streaming is an open block", () => {
        expect(splitCodeFences("See:\n```bash\nbun install\nbun t")).toEqual([
            { kind: "text", text: "See:" },
            { kind: "code", code: "bun install\nbun t", lang: "bash", closed: false },
        ]);
    });

    test("~~~ fences, no language, longer fences contain shorter ones, plain text untouched", () => {
        expect(splitCodeFences("~~~\nx\n~~~")).toEqual([{ kind: "code", code: "x", lang: "", closed: true }]);
        expect(splitCodeFences("````md\n```js\nlet a\n```\n````")[0]).toEqual({
            kind: "code", code: "```js\nlet a\n```", lang: "md", closed: true,
        });
        expect(splitCodeFences("just `inline` text")).toEqual([{ kind: "text", text: "just `inline` text" }]);
    });

    test("fenceFiletype", () => {
        expect(fenceFiletype("TSX")).toBe("typescript");
        expect(fenceFiletype("json")).toBe("javascript");
        expect(fenceFiletype("python")).toBe("python");
        expect(fenceFiletype("")).toBeUndefined();
    });
});

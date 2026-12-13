import { describe, expect, test } from "bun:test";
import { buildSystemPrompt } from "./system-prompt";

describe("buildSystemPrompt", () => {
    test("lists tools for tool-capable models", () => {
        const prompt = buildSystemPrompt({ mode: "BUILD" });
        expect(prompt).toContain("You have these tools available");
        expect(prompt).toContain("**bash**");
    });

    test("chat-only models are told they have no tools and must not fake tool calls", () => {
        for (const mode of ["BUILD", "PLAN"] as const) {
            const prompt = buildSystemPrompt({ mode, tools: false });
            expect(prompt).not.toContain("You have these tools available");
            expect(prompt).toContain("cannot call tools");
            expect(prompt).toContain("Never write tool calls");
        }
    });

    test("PLAN asks for exact code excerpts in fenced blocks, never edits", () => {
        const plan = buildSystemPrompt({ mode: "PLAN" });
        expect(plan).toContain("fenced code block");
        expect(plan).toContain("```ts");
        expect(plan).toContain("you do not edit files");
        expect(buildSystemPrompt({ mode: "BUILD" })).not.toContain("fenced code block");
    });
});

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

    test("each mode gets its own section and only its own tools", () => {
        for (const mode of ["BUILD", "PLAN", "ASK", "REVIEW", "DEBUG", "YOLO"] as const) {
            expect(buildSystemPrompt({ mode })).toContain(`## Mode: ${mode}`);
        }
        expect(buildSystemPrompt({ mode: "ASK" })).not.toContain("**writeFile**");
        expect(buildSystemPrompt({ mode: "REVIEW" })).toContain("**git**");
        expect(buildSystemPrompt({ mode: "REVIEW" })).not.toContain("**bash**");
        expect(buildSystemPrompt({ mode: "DEBUG" })).toContain("**bash**");
    });

    test("approval modes say what to do when a call is declined; YOLO warns instead", () => {
        expect(buildSystemPrompt({ mode: "BUILD" })).toContain("If a call is declined");
        expect(buildSystemPrompt({ mode: "DEBUG" })).toContain("If a call is declined");
        expect(buildSystemPrompt({ mode: "YOLO" })).not.toContain("If a call is declined");
        expect(buildSystemPrompt({ mode: "YOLO" })).toContain("Never run destructive commands");
    });

    test("skills: opencode-style guidance and <available_skills>, escaped", () => {
        const prompt = buildSystemPrompt({
            mode: "PLAN",
            skills: [{ name: "pdf", description: "Fill <forms> & more" }],
        });
        expect(prompt).toContain("**skill**");
        expect(prompt).toContain("<available_skills>");
        expect(prompt).toContain("<name>pdf</name>");
        expect(prompt).toContain("Fill &lt;forms&gt; &amp; more");
        expect(prompt).toContain("@skill:<name>");
        expect(buildSystemPrompt({ mode: "PLAN" })).not.toContain("<available_skills>");
    });

    test("chat-only models are told to use attached skills, not the tool", () => {
        const prompt = buildSystemPrompt({ mode: "BUILD", tools: false, skills: [{ name: "pdf", description: "x" }] });
        expect(prompt).not.toContain("<available_skills>");
        expect(prompt).toContain("cannot load skills yourself");
    });

    test("@ attachments are explained to every model", () => {
        for (const tools of [true, false]) {
            const prompt = buildSystemPrompt({ mode: "ASK", tools });
            expect(prompt).toContain("<skill_content");
            expect(prompt).toContain("<file path=");
        }
    });

    test("MCP servers and their instructions", () => {
        const prompt = buildSystemPrompt({ mode: "BUILD", mcpServers: [{ name: "github", instructions: "Use issues." }] });
        expect(prompt).toContain("# MCP tools");
        expect(prompt).toContain('<mcp_server name="github">');
        expect(prompt).toContain("Use issues.");
        expect(buildSystemPrompt({ mode: "BUILD" })).not.toContain("# MCP tools");
    });
});

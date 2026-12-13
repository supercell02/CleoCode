import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";

import { ThemeProvider } from "../../providers/theme";
import { BotMessage } from "./bot-message";

const answer = [
    "Here is the **entry point**:",
    "",
    "```ts",
    "export function add(a: number, b: number) {",
    "  return a + b; // sum",
    "}",
    "```",
    "",
    "Run it with `bun run dev`.",
    "",
    "## Next steps",
    "- add **tests**",
    "1. ship it",
].join("\n");

test("answers: code block in a surface-coloured panel with its language; all visible on the first frame", async () => {
    const { renderOnce, captureCharFrame, captureSpans, renderer } = await testRender(
        <ThemeProvider>
            <BotMessage parts={[{ type: "text", text: answer, state: "done" }] as never[]} model="gpt-5.4" mode="BUILD" />
        </ThemeProvider>,
        { width: 70, height: 24 },
    );
    await renderOnce();
    const screen = captureCharFrame();
    if (process.env.PRINT_FRAMES) console.log(screen);

    expect(screen).toContain("Here is the entry point:");
    expect(screen).not.toContain("**");
    expect(screen).not.toContain("```");
    expect(screen).toContain("Next steps");
    expect(screen).not.toContain("##");
    expect(screen).toContain("• add tests");
    expect(screen).toContain("1. ship it");
    expect(screen).toMatch(/^\s+ts\s*$/m);
    expect(screen).toContain("export function add(a: number, b: number) {");
    expect(screen).toContain("  return a + b; // sum");
    expect(screen).toContain("Run it with bun run dev.");

    // Code lines sit on the panel background, unlike the prose line.
    const lines = captureSpans().lines;
    const bgAt = (needle: string) => {
        const line = lines.find((l) => l.spans.map((s) => s.text).join("").includes(needle))!;
        return JSON.stringify(line.spans.find((span) => span.text.includes(needle.split(" ")[0]!))?.bg);
    };
    expect(bgAt("export function")).not.toBe(bgAt("Here is the"));
    renderer.destroy();
});

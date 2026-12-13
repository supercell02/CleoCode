import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";

import { ThemeProvider } from "../../providers/theme";
import { BotMessage } from "./bot-message";

const parts = [
    { type: "step-start" },
    { type: "reasoning", text: "" },
    { type: "reasoning", text: "\n  I should look at the entry file first.\n" },
    { type: "tool-readFile", toolCallId: "t1", state: "output-available", input: { path: "src/index.ts" }, output: "..." },
    { type: "tool-grep", toolCallId: "t2", state: "output-available", input: { pattern: "TODO", path: "src", include: "*.ts" }, output: "..." },
    { type: "tool-bash", toolCallId: "t3", state: "output-error", input: { command: "bun test\n--watch", description: "Run tests" }, errorText: "exit 1\nmore" },
    { type: "tool-editFile", toolCallId: "t4", state: "input-available", input: { path: "src/a.ts", oldString: "x", newString: "y" } },
    { type: "text", text: "Done." },
] as never[];

async function render(streaming: boolean) {
    const { renderOnce, captureCharFrame, renderer } = await testRender(
        <ThemeProvider>
            <BotMessage parts={parts} model="gpt-5.4" mode="BUILD" streaming={streaming} />
        </ThemeProvider>,
        { width: 90, height: 18 },
    );
    await renderOnce();
    const screen = captureCharFrame();
    renderer.destroy();
    if (process.env.PRINT_FRAMES) console.log(screen);
    return screen;
}

test("thinking: no text, ever; a Thinking… indicator only while the model is thinking", async () => {
    const thinking = [{ type: "step-start" }, { type: "reasoning", text: "secret plan", state: "streaming" }] as never[];
    const { renderOnce, captureCharFrame, renderer } = await testRender(
        <ThemeProvider>
            <BotMessage parts={thinking} model="gpt-5.4" mode="BUILD" streaming />
        </ThemeProvider>,
        { width: 60, height: 8 },
    );
    await renderOnce();
    const screen = captureCharFrame();
    renderer.destroy();
    expect(screen).toContain("Thinking…");
    expect(screen).not.toContain("secret plan");
});

test("finished reply: thinking and tool calls are hidden, the answer stays", async () => {
    const screen = await render(false);
    expect(screen).toContain("Done.");
    for (const hidden of ["Thinking", "→ Read", "✱ Grep", "$ bun test", "exit 1", "← Edit"]) expect(screen).not.toContain(hidden);
});

test("while streaming: thinking and tool calls render opencode-style, one line per tool", async () => {
    const screen = await render(true);

    expect(screen).not.toContain("I should look at the entry file first.");
    expect(screen).not.toContain("Thinking…"); // the model moved on to tools and text
    expect(screen).toContain("→ Read src/index.ts");
    expect(screen).toContain('✱ Grep "TODO" in src (*.ts)');
    expect(screen).toContain("$ bun test…  Run tests");
    expect(screen).toContain("exit 1");
    expect(screen).toContain("← Edit src/a.ts …");
    expect(screen).not.toContain("[object Object]");
    // The four tool calls sit on consecutive lines (one block, no gaps).
    const lines = screen.split("\n");
    const read = lines.findIndex((line) => line.includes("→ Read"));
    expect(lines[read + 1]).toContain("✱ Grep");
    expect(lines[read + 2]).toContain("$ bun test");
});

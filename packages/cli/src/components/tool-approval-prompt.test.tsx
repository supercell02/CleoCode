import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";

import { KeyboardLayerProvider } from "../providers/keyboard-layer";
import { ThemeProvider } from "../providers/theme";
import type { ApprovalDecision } from "../lib/tool-approval";
import { ToolApprovalPrompt } from "./tool-approval-prompt";

const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

async function renderPrompt(onRespond: (decision: ApprovalDecision) => void) {
    const result = await testRender(
        <ThemeProvider>
            <KeyboardLayerProvider>
                <ToolApprovalPrompt
                    request={{ toolCallId: "t1", toolName: "editFile", input: { path: "src/a.ts", oldString: "a = 1", newString: "a = 2" } }}
                    onRespond={onRespond}
                />
            </KeyboardLayerProvider>
        </ThemeProvider>,
        { width: 90, height: 10 },
    );
    await wait();
    await result.renderOnce();
    return result;
}

test("shows the edit as a diff with the key hints", async () => {
    const { captureCharFrame, renderer } = await renderPrompt(() => {});
    const screen = captureCharFrame();
    expect(screen).toContain("Edit file");
    expect(screen).toContain("src/a.ts");
    expect(screen).toContain("- a = 1");
    expect(screen).toContain("+ a = 2");
    expect(screen).toContain("always allow Edit File this session");
    renderer.destroy();
});

for (const [key, decision] of [["y", "allow"], ["a", "always"], ["n", "deny"]] as const) {
    test(`${key} answers ${decision}`, async () => {
        const answers: ApprovalDecision[] = [];
        const { mockInput, renderer } = await renderPrompt((d) => answers.push(d));
        mockInput.pressKey(key);
        await wait();
        expect(answers).toEqual([decision]);
        renderer.destroy();
    });
}

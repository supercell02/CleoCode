import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryRouter } from "react-router";
import { testRender } from "@opentui/react/test-utils";

import { DialogProvider } from "../providers/dialog";
import { KeyboardLayerProvider } from "../providers/keyboard-layer";
import { PromptConfigProvider } from "../providers/prompt-config";
import { ThemeProvider } from "../providers/theme";
import { ToastProvider } from "../providers/toast";
import { configureKeyStoreForTests, type SecretsBackend } from "../lib/key-store";
import { setModelConfigFileForTests } from "../lib/model-selection";
import { clearMentionIndex } from "../lib/mention-candidates";
import { InputBar } from "./input-bar";

const project = mkdtempSync(join(tmpdir(), "cleocode-inputbar-"));
mkdirSync(join(project, "src", "screens"), { recursive: true });
writeFileSync(join(project, "src", "screens", "home.tsx"), "x");
writeFileSync(join(project, "README.md"), "x");
const backend: SecretsBackend = { get: async () => null, set: async () => {}, delete: async () => false };
configureKeyStoreForTests({ backend, dir: project });
setModelConfigFileForTests(join(project, "config.json"));
const originalCwd = process.cwd();
process.chdir(project);
clearMentionIndex();
afterAll(() => {
    process.chdir(originalCwd);
    rmSync(project, { recursive: true, force: true });
});

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

test("@ autocomplete: suggestions while typing, Tab completes a file and closes the menu", async () => {
    let sent = "";
    const { renderOnce, captureCharFrame, mockInput, renderer } = await testRender(
        <MemoryRouter>
            <ThemeProvider>
                <ToastProvider>
                    <KeyboardLayerProvider>
                        <DialogProvider>
                            <PromptConfigProvider>
                                <box width="100%" height="100%" justifyContent="flex-end">
                                    <InputBar onSubmit={(text) => (sent = text)} />
                                </box>
                            </PromptConfigProvider>
                        </DialogProvider>
                    </KeyboardLayerProvider>
                </ToastProvider>
            </ThemeProvider>
        </MemoryRouter>,
        { width: 80, height: 16 },
    );
    const frame = async () => {
        await wait();
        await renderOnce();
        return captureCharFrame();
    };

    await mockInput.typeText("explain @hom");
    let screen = await frame();
    if (process.env.PRINT_FRAMES) console.log(screen);
    expect(screen).toContain("src/screens/home.tsx");
    expect(screen).toContain("File");

    mockInput.pressTab();
    screen = await frame();
    if (process.env.PRINT_FRAMES) console.log(screen);
    expect(screen).toContain("explain @src/screens/home.tsx");
    expect(screen).not.toMatch(/home\.tsx\s+File/); // menu closed

    // Folders keep the menu open to go deeper.
    await mockInput.typeText("and @sr");
    screen = await frame();
    expect(screen).toMatch(/src\/\s+Folder/);
    mockInput.pressTab();
    screen = await frame();
    if (process.env.PRINT_FRAMES) console.log(screen);
    expect(screen).toContain("and @src/");
    expect(screen).toMatch(/src\/screens\/\s+Folder/);

    mockInput.pressEscape();
    await frame();
    mockInput.pressEnter();
    await frame();
    expect(sent).toBe("explain @src/screens/home.tsx and @src/");
    renderer.destroy();
});

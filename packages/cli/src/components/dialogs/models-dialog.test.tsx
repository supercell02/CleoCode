import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useEffect, useState } from "react";
import { testRender } from "@opentui/react/test-utils";

import { DialogProvider, useDialog } from "../../providers/dialog";
import { KeyboardLayerProvider } from "../../providers/keyboard-layer";
import { ThemeProvider } from "../../providers/theme";
import { ToastProvider } from "../../providers/toast";
import { configureKeyStoreForTests, setKey, type SecretsBackend } from "../../lib/key-store";
import { setModelConfigFileForTests } from "../../lib/model-selection";
import { ModelsDialogContent } from "./models-dialog";

const vault = new Map<string, string>();
const backend: SecretsBackend = {
    get: async ({ name }) => vault.get(name) ?? null,
    set: async ({ name, value }) => void vault.set(name, value),
    delete: async ({ name }) => vault.delete(name),
};
const dir = mkdtempSync(join(tmpdir(), "cleocode-models-ui-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let chosen = "";
function OpenModels() {
    const dialog = useDialog();
    const [model, setModel] = useState("gpt-5.4");
    useEffect(() => {
        dialog.open({
            title: "Select Model",
            width: 100,
            children: <ModelsDialogContent mode="BUILD" currentModel={model} onSelectModel={(id) => { chosen = id; setModel(id); }} />,
        });
    }, []);
    return <box />;
}

const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

test("/models: shows BYOK models for a saved key, search and select", async () => {
    configureKeyStoreForTests({ backend, dir });
    setModelConfigFileForTests(join(dir, "config.json"));
    await setKey("nvidia", "nvapi-test-key-1234567890");

    const { renderOnce, captureCharFrame, mockInput, renderer } = await testRender(
        <ThemeProvider>
            <ToastProvider>
                <KeyboardLayerProvider>
                    <DialogProvider>
                        <OpenModels />
                    </DialogProvider>
                </KeyboardLayerProvider>
            </ToastProvider>
        </ThemeProvider>,
        { width: 110, height: 30 },
    );
    const frames: string[] = [];
    const frame = async () => {
        await settle();
        await renderOnce();
        frames.push(captureCharFrame());
        return frames.at(-1)!;
    };

    expect(await frame()).toContain("CleoCode › gpt-5.4");

    await mockInput.typeText("kimi");
    const screen = await frame();
    expect(screen).toContain("NVIDIA › Kimi K3.1 Pro");
    expect(screen).toMatch(/tools · reasoning · 1M · (free|n\/a)/);

    mockInput.pressEnter();
    await frame();
    expect(chosen).toBe("nvidia:moonshotai/kimi-k3.1-pro");

    if (process.env.PRINT_FRAMES) await Bun.write(process.env.PRINT_FRAMES, frames.join("\n" + "=".repeat(110) + "\n"));
    renderer.destroy();
});

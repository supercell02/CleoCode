import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useEffect } from "react";
import { testRender } from "@opentui/react/test-utils";

import { DialogProvider, useDialog } from "../../providers/dialog";
import { KeyboardLayerProvider } from "../../providers/keyboard-layer";
import { ThemeProvider } from "../../providers/theme";
import { ToastProvider } from "../../providers/toast";
import { configureKeyStoreForTests, getKeyEntry, type SecretsBackend } from "../../lib/key-store";
import { KeysDialogContent } from "./keys-dialog";

// Rendering to an in-memory screen, not React DOM: act() warnings don't apply.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

const KEY = "nvapi-SECRETVALUEDONOTSHOW9z8y";
const vault = new Map<string, string>();
const backend: SecretsBackend = {
    get: async ({ name }) => vault.get(name) ?? null,
    set: async ({ name, value }) => void vault.set(name, value),
    delete: async ({ name }) => vault.delete(name),
};
const dir = mkdtempSync(join(tmpdir(), "cleocode-keys-ui-"));
const realFetch = globalThis.fetch;
const checked: string[] = [];

beforeAll(() => {
    configureKeyStoreForTests({ backend, dir });
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const auth = new Headers(init?.headers).get("authorization");
        checked.push(`${String(url)} ${auth}`);
        // Like NVIDIA's key check: accepted key → 400 (no messages), no key → 401.
        return new Response("{}", { status: auth ? 400 : 401 });
    }) as typeof fetch;
});

afterAll(() => {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
});

function OpenKeys() {
    const dialog = useDialog();
    useEffect(() => {
        dialog.open({ title: "Provider keys", children: <KeysDialogContent /> });
    }, []);
    return <box />;
}

const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

test("/keys: search, enter a pasted key, check it, save it, never show it", async () => {
    const { renderOnce, captureCharFrame, mockInput, renderer } = await testRender(
        <ThemeProvider>
            <ToastProvider>
                <KeyboardLayerProvider>
                    <DialogProvider>
                        <OpenKeys />
                    </DialogProvider>
                </KeyboardLayerProvider>
            </ToastProvider>
        </ThemeProvider>,
        { width: 100, height: 30 },
    );
    const frames: string[] = [];
    const frame = async () => {
        await settle();
        await renderOnce();
        const text = captureCharFrame();
        frames.push(text);
        return text;
    };

    expect(await frame()).toContain("Provider keys");

    await mockInput.typeText("nvidia");
    expect(await frame()).toContain("NVIDIA");

    mockInput.pressEnter(); // pick NVIDIA
    let screen = await frame();
    expect(screen).toContain("Enter key");
    expect(screen).toContain("not set");

    // "Enter key" is the first action unless NVIDIA_API_KEY is set in this shell.
    const actions = screen.split("\n");
    const enterRow = actions.findIndex((line) => line.includes("Enter key"));
    const envRow = actions.findIndex((line) => line.includes("from your environment"));
    if (envRow !== -1 && envRow < enterRow) mockInput.pressArrow("down");
    mockInput.pressEnter();
    expect(await frame()).toContain("API key");

    await mockInput.pasteBracketedText(KEY);
    screen = await frame();
    expect(screen).toContain("•••");

    mockInput.pressEnter();
    await settle(200);
    screen = await frame();

    expect(vault.get("byok:nvidia")).toBe(KEY);
    expect(getKeyEntry("nvidia")).toMatchObject({ source: "keychain", hint: "9z8y", status: "valid" });
    expect(checked).toContain(`https://integrate.api.nvidia.com/v1/chat/completions Bearer ${KEY}`);
    expect(screen).toContain("••••9z8y");

    if (process.env.PRINT_FRAMES) await Bun.write(process.env.PRINT_FRAMES, frames.join("\n" + "=".repeat(100) + "\n"));
    for (const text of frames) expect(text).not.toContain("SECRETVALUE");
    renderer.destroy();
});

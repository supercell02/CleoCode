import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useEffect } from "react";
import { testRender } from "@opentui/react/test-utils";

import { ThemeProvider } from "../providers/theme";
import { PromptConfigProvider, usePromptConfig } from "../providers/prompt-config";
import { configureKeyStoreForTests, type SecretsBackend } from "../lib/key-store";
import { setModelConfigFileForTests } from "../lib/model-selection";
import { StatusBar } from "./status-bar";

const dir = mkdtempSync(join(tmpdir(), "cleocode-status-"));
const backend: SecretsBackend = { get: async () => null, set: async () => {}, delete: async () => false };
configureKeyStoreForTests({ backend, dir });
setModelConfigFileForTests(join(dir, "config.json"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SOME_USAGE = { totalTokens: 12_400, costUsd: 0.042, unpricedTokens: 500 };

function WithModel({ model, usage }: { model: string; usage: typeof SOME_USAGE | null }) {
    const { setModel } = usePromptConfig();
    useEffect(() => setModel(model), [model, setModel]);
    return <StatusBar usage={usage} />;
}

async function render(model: string, usage: typeof SOME_USAGE | null = SOME_USAGE) {
    const { renderOnce, captureCharFrame, renderer } = await testRender(
        <ThemeProvider>
            <PromptConfigProvider>
                <WithModel model={model} usage={usage} />
            </PromptConfigProvider>
        </ThemeProvider>,
        { width: 100, height: 3 },
    );
    await renderOnce();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await renderOnce();
    const frame = captureCharFrame();
    renderer.destroy();
    return frame;
}

test("model without tools: no hint in the bar; usage still fits", async () => {
    const frame = await render("nvidia:someone/custom-model");
    expect(frame).toContain("Build › nvidia:someone/custom-model");
    expect(frame).not.toContain("no tools");
    expect(frame).toContain("12.4k tok ($0.0420 + n/a)");
});

test("platform model: no hint", async () => {
    const frame = await render("gpt-5.4");
    expect(frame).toContain("Build › gpt-5.4");
    expect(frame).not.toContain("no tools");
});

test("new session (no usage yet): no token / cost total", async () => {
    for (const usage of [null, { totalTokens: 0, costUsd: 0, unpricedTokens: 0 }]) {
        const frame = await render("gpt-5.4", usage);
        expect(frame).toContain("Build › gpt-5.4");
        expect(frame).not.toContain("tok");
        expect(frame).not.toContain("$");
    }
});

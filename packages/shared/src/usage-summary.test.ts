import { describe, expect, test } from "bun:test";

import { indexCatalog, normalizeModelsDev } from "./catalog";
import { summarizeUsage } from "./usage-summary";

const { catalog } = normalizeModelsDev({
    acme: {
        id: "acme",
        name: "Acme",
        env: ["ACME_API_KEY"],
        models: {
            m: {
                id: "fast",
                type: "chat",
                name: "Fast",
                capabilities: { tools: { supported: true } },
                cost: { text: { input: { price: 1 }, output: { price: 4 } } },
                api: { "chat-completions": { base_url: "https://api.acme.example.com/v1", sdk: { aisdk: "@ai-sdk/openai-compatible" } } },
            },
        },
    },
});
const index = indexCatalog(catalog);
const usage = (inputTokens: number, outputTokens: number) => ({ inputTokens, outputTokens });

describe("summarizeUsage", () => {
    test("catalog prices BYOK models when a catalog is given", () => {
        const messages = [{ id: "a", metadata: { model: "acme:fast", billing: "byok" as const, usage: usage(1_000_000, 250_000) } }];
        expect(summarizeUsage(messages, index).byok).toMatchObject({ costUsd: 2, unpricedTokens: 0 });
        // Without the catalog the same model is unknown → counted as unpriced.
        expect(summarizeUsage(messages).byok).toMatchObject({ costUsd: 0, unpricedTokens: 1_250_000 });
    });

    test("skips incomplete usage and unknown platform ids; never throws", () => {
        const summary = summarizeUsage([
            { id: "1", metadata: { model: "acme:fast", usage: usage(10, Number.NaN) } },
            { id: "2", metadata: { model: "acme:fast", usage: { inputTokens: 5 } } },
            { id: "3", metadata: { model: "gpt-99", usage: usage(5, 5) } },
            { id: "4", metadata: null },
            { id: "5" },
        ], index);
        expect(summary.perMessage).toEqual([]);
        expect(summary.totalTokens).toBe(0);
    });
});

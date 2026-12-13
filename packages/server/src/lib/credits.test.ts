import { describe, expect, test } from "bun:test";
import { calculateCreditsForUsage, estimateCostUsd, getSessionUsage } from "./credits";
import { SUPPORTED_CHAT_MODELS, findSupportedChatModel } from "@CleoCode/shared";
import type { LanguageModelUsage } from "ai";

function makeUsage(inputTokens?: number, outputTokens?: number): LanguageModelUsage {
    return {
        inputTokens,
        outputTokens,
        totalTokens:
            inputTokens != null && outputTokens != null
                ? inputTokens + outputTokens
                : undefined,
        inputTokenDetails: {
            noCacheTokens: undefined,
            cacheReadTokens: undefined,
            cacheWriteTokens: undefined,
        },
        outputTokenDetails: {
            textTokens: undefined,
            reasoningTokens: undefined,
        },
    };
}

describe("calculateCreditsForUsage", () => {
    test("gpt-5.4 1k in / 500 out = $0.01 = 1 credit", () => {
        const r = calculateCreditsForUsage({
            provider: "openai",
            model: "gpt-5.4",
            usage: makeUsage(1000, 500),
        });
        // (1000*2.5 + 500*15) / 1M = 0.01
        expect(r.costUsd).toBeCloseTo(0.01, 10);
        expect(r.credits).toBe(1);
        expect(r.inputTokens).toBe(1000);
        expect(r.outputTokens).toBe(500);
        expect(r.totalTokens).toBe(1500);
    });

    test("per-model pricing differs (claude-sonnet-4-6)", () => {
        const usage = makeUsage(1000, 500);
        const r = calculateCreditsForUsage({
            provider: "anthropic",
            model: "claude-sonnet-4-6",
            usage,
        });
        // (1000*3 + 500*15) / 1M = 0.0105 -> ceil(0.0105/0.01) = 2
        expect(r.costUsd).toBeCloseTo(0.0105, 10);
        expect(r.credits).toBe(2);
    });

    test("zero usage = 0 credits, 0 USD", () => {
        const r = calculateCreditsForUsage({
            provider: "openai",
            model: "gpt-5.4",
            usage: makeUsage(0, 0),
        });
        expect(r.costUsd).toBe(0);
        expect(r.credits).toBe(0);
        expect(r.totalTokens).toBe(0);
    });

    test("small usage rounds up to minimum 1 credit", () => {
        const r = calculateCreditsForUsage({
            provider: "openai",
            model: "gpt-6-luna",
            usage: makeUsage(10, 10),
        });
        // (10*0.1 + 10*0.5)/1M = 0.000006 -> 1 credit
        expect(r.costUsd).toBeGreaterThan(0);
        expect(r.credits).toBe(1);
    });

    test("missing inputTokens throws (strict billing path)", () => {
        expect(() =>
            calculateCreditsForUsage({
                provider: "openai",
                model: "gpt-5.4",
                usage: makeUsage(undefined, 100),
            }),
        ).toThrow("Credit conversion requires both input and output token counts.");
    });

    test("missing outputTokens throws", () => {
        expect(() =>
            calculateCreditsForUsage({
                provider: "openai",
                model: "gpt-5.4",
                usage: makeUsage(100, undefined),
            }),
        ).toThrow("Credit conversion requires both input and output token counts.");
    });

    test("unknown model throws Unsupported billing model", () => {
        expect(() =>
            calculateCreditsForUsage({
                provider: "openai",
                model: "gpt-99",
                usage: makeUsage(100, 100),
            }),
        ).toThrow("Unsupported billing model");
    });

    test("wrong provider for model throws", () => {
        expect(() =>
            calculateCreditsForUsage({
                provider: "anthropic",
                model: "gpt-5.4",
                usage: makeUsage(100, 100),
            }),
        ).toThrow("Unsupported billing model");
    });

    test("unknown provider throws", () => {
        expect(() =>
            calculateCreditsForUsage({
                provider: "nobody",
                model: "gemini-x",
                usage: makeUsage(100, 100),
            }),
        ).toThrow("Provider nobody is not supported.");
    });

    test("reasoning tokens are not double-counted (outputTokens already includes them)", () => {
        // Provider reports reasoning inside outputTokens; we bill outputTokens only.
        const withReasoning: LanguageModelUsage = {
            ...makeUsage(1000, 2000),
            outputTokenDetails: { textTokens: 500, reasoningTokens: 1500 },
        };
        const model = findSupportedChatModel("claude-sonnet-4-6")!;
        const expected = estimateCostUsd(
            { inputTokens: 1000, outputTokens: 2000 },
            model.pricing,
        );
        const r = calculateCreditsForUsage({
            provider: "anthropic",
            model: "claude-sonnet-4-6",
            usage: withReasoning,
        });
        expect(r.costUsd).toBeCloseTo(expected, 10);
    });

    test("every supported model calculates without throwing", () => {
        for (const m of SUPPORTED_CHAT_MODELS) {
            const r = calculateCreditsForUsage({
                provider: m.provider,
                model: m.id,
                usage: makeUsage(100, 100),
            });
            expect(r.totalTokens).toBe(200);
            // Free models cost nothing; every paid model costs at least 1 credit.
            if ("free" in m) expect(r.credits).toBe(0);
            else expect(r.credits).toBeGreaterThanOrEqual(1);
        }
    });
});

describe("getSessionUsage", () => {
    test("empty session = zeros", () => {
        const r = getSessionUsage([]);
        expect(r).toMatchObject({
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            costUsd: 0,
            credits: 0,
            unpricedTokens: 0,
            perMessage: [],
        });
        expect(r.billing.byok.byProvider).toEqual([]);
    });

    test("multi-message same model sums correctly", () => {
        const r = getSessionUsage([
            { id: "m1", metadata: { model: "gpt-5.4", usage: makeUsage(1000, 500) } },
            { id: "m2", metadata: { model: "gpt-5.4", usage: makeUsage(2000, 1000) } },
        ]);
        // msg1: (1000*2.5+500*15)/1M = 0.01; msg2: (2000*2.5+1000*15)/1M = 0.02
        expect(r.inputTokens).toBe(3000);
        expect(r.outputTokens).toBe(1500);
        expect(r.totalTokens).toBe(4500);
        expect(r.costUsd).toBeCloseTo(0.03, 10);
        expect(r.credits).toBe(3);
        expect(r.perMessage).toHaveLength(2);
        expect(r.perMessage[0]!.messageId).toBe("m1");
        expect(r.perMessage[0]!.costUsd).toBeCloseTo(0.01, 10);
    });

    test("mixed-model session uses per-message pricing", () => {
        const r = getSessionUsage([
            { id: "m1", metadata: { model: "gpt-5.4", usage: makeUsage(1000, 0) } },
            { id: "m2", metadata: { model: "claude-sonnet-4-6", usage: makeUsage(1000, 0) } },
        ]);
        // gpt-5.4: 1000*2.5/1M = 0.0025; sonnet: 1000*3/1M = 0.003; total 0.0055
        expect(r.inputTokens).toBe(2000);
        expect(r.costUsd).toBeCloseTo(0.0055, 10);
        expect(r.credits).toBe(1);
        expect(r.perMessage[0]!.provider).toBe("openai");
        expect(r.perMessage[1]!.provider).toBe("anthropic");
    });

    test("messages without usage / model / unknown model are skipped, never throw", () => {
        const r = getSessionUsage([
            { id: "user-1", metadata: { model: "gpt-5.4" } },
            { id: "aborted", metadata: { model: "gpt-5.4", usage: makeUsage(undefined, 100) } },
            { id: "no-meta" },
            { id: "unknown", metadata: { model: "gpt-99", usage: makeUsage(9999, 9999) } },
            { id: "good", metadata: { model: "gpt-5.4", usage: makeUsage(100, 100) } },
        ]);
        expect(r.inputTokens).toBe(100);
        expect(r.outputTokens).toBe(100);
        expect(r.totalTokens).toBe(200);
        expect(r.perMessage).toHaveLength(1);
        expect(r.perMessage[0]!.messageId).toBe("good");
    });

    test("rounding: per-message 6 decimals, session total 4 decimals", () => {
        const r = getSessionUsage([
            { id: "m1", metadata: { model: "gpt-6-luna", usage: makeUsage(1, 1) } },
        ]);
        // raw: (0.1+0.5)/1M = 0.0000006 -> 6dp = 0.000001; total 4dp = 0
        expect(r.perMessage[0]!.costUsd).toBe(0.000001);
        expect(r.costUsd).toBe(0);
        expect(r.credits).toBe(0);
    });
});

describe("mixed credits + BYOK sessions (BYOK Phase 5)", () => {
    test("credits count only CleoCode models; BYOK cost is split out", () => {
        const r = getSessionUsage([
            { id: "p", metadata: { model: "gpt-5.4", billing: "credits", usage: makeUsage(1_000_000, 0) } },
            // Curated BYOK price (overlay): xAI grok-4.7 $2 / $6.
            { id: "x", metadata: { model: "xai:grok-4.7", billing: "byok", usage: makeUsage(1_000_000, 0) } },
            // NVIDIA has no price: counted, unpriced.
            { id: "n", metadata: { model: "nvidia:moonshotai/kimi-k3.1-pro", billing: "byok", usage: makeUsage(400, 100) } },
        ]);
        expect(r.costUsd).toBe(4.5); // 2.5 platform + 2 BYOK
        expect(r.credits).toBe(250); // $2.50 only
        expect(r.totalTokens).toBe(2_000_500);
        expect(r.unpricedTokens).toBe(500);
        expect(r.billing.credits).toMatchObject({ costUsd: 2.5, totalTokens: 1_000_000, unpricedTokens: 0 });
        expect(r.billing.byok).toMatchObject({ costUsd: 2, totalTokens: 1_000_500, unpricedTokens: 500 });
        expect(r.billing.byok.byProvider.map((p) => [p.provider, p.costUsd, p.unpricedTokens])).toEqual([
            ["xai", 2, 0],
            ["nvidia", 0, 500],
        ]);
        expect(r.perMessage.find((m) => m.messageId === "n")).toMatchObject({ priced: false, costUsd: 0, billing: "byok" });
    });

    test("old messages without billing are inferred from the id", () => {
        const r = getSessionUsage([
            { id: "x", metadata: { model: "xai:grok-4.7", usage: makeUsage(1_000_000, 0) } },
        ]);
        expect(r.credits).toBe(0);
        expect(r.billing.byok.costUsd).toBe(2);
    });
});

describe("retired models (gpt-5.4-nano -> gpt-6-luna)", () => {
    test("history on a retired model is still priced in session totals", () => {
        const r = getSessionUsage([
            { id: "old", metadata: { model: "gpt-5.4-nano", usage: makeUsage(1_000_000, 1_000_000) } },
            { id: "new", metadata: { model: "gpt-6-luna", usage: makeUsage(1_000_000, 1_000_000) } },
        ]);
        // nano 0.2 + 1.25 = 1.45; luna 0.1 + 0.5 = 0.6
        expect(r.perMessage.map((m) => m.costUsd)).toEqual([1.45, 0.6]);
        expect(r.costUsd).toBe(2.05);
    });

    test("retired models can no longer be billed", () => {
        expect(() =>
            calculateCreditsForUsage({
                provider: "openai",
                model: "gpt-5.4-nano",
                usage: makeUsage(10, 10),
            }),
        ).toThrow("Unsupported billing model");
    });
});

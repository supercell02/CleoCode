import { describe, expect, test } from "bun:test";
import { isSupportedChatModel } from "./models";

describe("isSupportedChatModel", () => {
    test("accepts supported models and rejects retired/unknown ones", () => {
        expect(isSupportedChatModel("gpt-6-luna")).toBe(true);
        expect(isSupportedChatModel("gpt-5.4")).toBe(true);
        expect(isSupportedChatModel("gpt-5.4-nano")).toBe(false);
        expect(isSupportedChatModel("not-a-model")).toBe(false);
    });
});

describe("Grok and Gemini as CleoCode models", () => {
    test("resolve to the xAI and Google SDKs with the right ids", async () => {
        const { resolveChatModel } = await import("./models");
        const grok = resolveChatModel("grok-4.7");
        expect(grok.provider).toBe("xai");
        expect((grok.model as { provider: string; modelId: string }).provider).toStartWith("xai");
        expect((grok.model as { modelId: string }).modelId).toBe("grok-4.7");

        for (const id of ["gemini-4-carbon", "gemini-4-hydrogen"]) {
            const gemini = resolveChatModel(id);
            expect(gemini.provider).toBe("google");
            expect((gemini.model as { provider: string }).provider).toStartWith("google");
            expect(gemini.providerOptions).toEqual({ google: { thinkingConfig: { includeThoughts: true } } });
        }
    });

    test("billed at the verified list prices", async () => {
        const { calculateCreditsForUsage } = await import("./credits");
        const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000 } as never;
        expect(calculateCreditsForUsage({ provider: "xai", model: "grok-4.7", usage }).costUsd).toBe(8);
        expect(calculateCreditsForUsage({ provider: "google", model: "gemini-4-carbon", usage }).costUsd).toBe(24);
        expect(calculateCreditsForUsage({ provider: "google", model: "gemini-4-hydrogen", usage }).costUsd).toBe(9);
    });
});

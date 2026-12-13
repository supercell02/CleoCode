import type { KeyCheck } from "./providers";
import { describe, expect, test } from "bun:test";

import {
    BYOK_MODELS,
    findByokModel,
    getByokModelsForProvider,
    isByokModelId,
    parseQualifiedModelId,
    resolveByokModel,
} from "./byok-models";
import { RETIRED_CHAT_MODELS, SUPPORTED_CHAT_MODELS } from "./models";
import { findChatModelPricing } from "./pricing";
import {
    API_KEY_PATTERN,
    AWS_REGION_PATTERN,
    AZURE_RESOURCE_NAME_PATTERN,
    PROVIDER_IDS,
    PROVIDERS,
    findProvider,
    getAllProviderKeyEnvVars,
    getCleoCodeKeyEnvVar,
    isProviderId,
} from "./providers";

describe("provider catalog", () => {
    test("every provider id has exactly one definition", () => {
        expect(PROVIDERS.map((p) => p.id).sort()).toEqual([...PROVIDER_IDS].sort());
    });

    test("every provider takes an API key", () => {
        for (const provider of PROVIDERS) {
            expect(provider.credentialFields.some((f) => f.name === "apiKey" && f.secret)).toBe(true);
        }
    });

    test("openai-compatible providers have a fixed https base URL", () => {
        for (const provider of PROVIDERS) {
            const p = provider as { kind: string; baseURL?: string };
            if (p.kind === "openai-compatible") {
                expect(p.baseURL).toStartWith("https://");
            }
        }
    });

    test("key checks are https; only POST checks carry a body and use no tokens", () => {
        for (const provider of PROVIDERS) {
            const check = (provider as { keyCheck?: KeyCheck }).keyCheck;
            if (!check) continue;
            expect(check.url).toStartWith("https://");
            if (check.method === "POST") {
                // A deliberately invalid request: authenticated, then rejected before generating.
                expect(JSON.parse(check.body!)).toMatchObject({ messages: [] });
                expect(check.acceptedStatuses?.length).toBeGreaterThan(0);
            } else {
                expect(check.body).toBeUndefined();
            }
        }
    });

    test("Tier 1 providers all have a key check", () => {
        for (const provider of PROVIDERS.filter((p) => p.tier === 1)) {
            expect((provider as { keyCheck?: unknown }).keyCheck).toBeDefined();
        }
    });

    test("multi-field providers ask for the extra field", () => {
        expect(findProvider("azure")?.credentialFields.map((f) => f.name)).toEqual([
            "apiKey",
            "resourceName",
        ]);
        expect(findProvider("amazon-bedrock")?.credentialFields.map((f) => f.name)).toEqual([
            "apiKey",
            "region",
        ]);
        // Vertex express mode: the key alone (global endpoint, no project).
        expect(findProvider("google-vertex")?.credentialFields.map((f) => f.name)).toEqual(["apiKey"]);
    });

    test("isProviderId", () => {
        expect(isProviderId("nvidia")).toBe(true);
        expect(isProviderId("NVIDIA")).toBe(false);
        expect(isProviderId("ollama")).toBe(false);
    });

    test("CleoCode fallback env var names", () => {
        expect(getCleoCodeKeyEnvVar("nvidia")).toBe("CLEOCODE_NVIDIA_API_KEY");
        const all = getAllProviderKeyEnvVars();
        expect(all).toContain("OPENAI_API_KEY");
        expect(all).toContain("NVIDIA_API_KEY");
        expect(all).toContain("CLEOCODE_ANTHROPIC_API_KEY");
        expect(new Set(all).size).toBe(all.length);
        // General cloud credentials are not BYOK keys; scrubbing them would break user tooling.
        expect(all).not.toContain("AWS_ACCESS_KEY_ID");
        expect(all).not.toContain("GOOGLE_APPLICATION_CREDENTIALS");
    });
});

describe("credential patterns", () => {
    test("API key", () => {
        expect(API_KEY_PATTERN.test("nvapi-abcdefgh12345")).toBe(true);
        expect(API_KEY_PATTERN.test("short")).toBe(false);
        expect(API_KEY_PATTERN.test("has space inside-key")).toBe(false);
        expect(API_KEY_PATTERN.test("line\nbreak-in-key")).toBe(false);
        expect(API_KEY_PATTERN.test("x".repeat(513))).toBe(false);
    });

    test("AWS region", () => {
        for (const ok of ["us-east-1", "eu-central-2", "ap-southeast-1", "us-gov-west-1"]) {
            expect(AWS_REGION_PATTERN.test(ok)).toBe(true);
        }
        for (const bad of ["us-east", "evil.com", "us-east-1.attacker.com", "US-EAST-1", ""]) {
            expect(AWS_REGION_PATTERN.test(bad)).toBe(false);
        }
    });

    test("Azure resource name cannot escape the subdomain", () => {
        expect(AZURE_RESOURCE_NAME_PATTERN.test("my-openai-resource")).toBe(true);
        for (const bad of ["a", "evil.com", "a/b", "-start", "end-", "UPPER", "x".repeat(65)]) {
            expect(AZURE_RESOURCE_NAME_PATTERN.test(bad)).toBe(false);
        }
    });
});

describe("qualified model ids", () => {
    test("parses on the first colon only", () => {
        expect(parseQualifiedModelId("nvidia:moonshotai/kimi-k3.1-pro")).toEqual({
            provider: "nvidia",
            modelId: "moonshotai/kimi-k3.1-pro",
        });
        expect(parseQualifiedModelId("amazon-bedrock:anthropic.claude-x-v1:0")).toEqual({
            provider: "amazon-bedrock",
            modelId: "anthropic.claude-x-v1:0",
        });
    });

    test("rejects malformed ids", () => {
        for (const bad of [
            "gpt-5.4",
            ":gpt-5.4",
            "openai:",
            "Upper:model",
            "openai: spaced",
            "openai:a b",
            "nvidia:../../etc",
            "nvidia:a?b=1",
            "nvidia:a#frag",
            `openai:${"m".repeat(201)}`,
        ]) {
            expect(parseQualifiedModelId(bad)).toBeNull();
        }
    });

    test("platform ids are never BYOK ids", () => {
        for (const model of [...SUPPORTED_CHAT_MODELS, ...RETIRED_CHAT_MODELS]) {
            expect(isByokModelId(model.id)).toBe(false);
        }
    });
});

describe("BYOK model catalog", () => {
    test("ids are unique, qualified and match provider + modelId", () => {
        const ids = BYOK_MODELS.map((m) => m.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const model of BYOK_MODELS) {
            expect(model.id).toBe(`${model.provider}:${model.modelId}`);
            expect(parseQualifiedModelId(model.id)).toEqual({
                provider: model.provider,
                modelId: model.modelId,
            });
            expect(isProviderId(model.provider)).toBe(true);
            expect(model.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
    });

    test("prices are positive when present", () => {
        for (const model of BYOK_MODELS) {
            if (!model.pricing) continue;
            expect(model.pricing.inputUsdPerMillionTokens).toBeGreaterThan(0);
            expect(model.pricing.outputUsdPerMillionTokens).toBeGreaterThan(0);
        }
    });

    test("every Tier 1 provider has at least one tool-capable model", () => {
        for (const provider of PROVIDERS.filter((p) => p.tier === 1)) {
            const models = getByokModelsForProvider(provider.id);
            expect(models.some((m) => m.supportsTools)).toBe(true);
        }
    });

    test("paid platform models are mirrored for the maker's own key", () => {
        for (const model of SUPPORTED_CHAT_MODELS.filter((m) => !("free" in m))) {
            const mirror = findByokModel(`${model.provider}:${model.id}`);
            expect(mirror?.pricing).toEqual(model.pricing);
        }
    });

    test("NVIDIA models have no per-token price (trial credits)", () => {
        for (const model of getByokModelsForProvider("nvidia")) {
            expect(model.pricing).toBeUndefined();
        }
    });

    test("NVIDIA models whose schema lacks tools stay tool-less", () => {
        for (const id of [
            "nvidia:nvidia/nemotron-3-ultra-550b-a55b",
            "nvidia:z-ai/glm-5.3-flash",
            "nvidia:poolside/laguna-xs-2.1",
            "nvidia:nvidia/nemotron-3.5-lightning-30b-a3b",
            "nvidia:nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
        ]) {
            expect(findByokModel(id)?.supportsTools).toBe(false);
        }
        expect(findByokModel("nvidia:moonshotai/kimi-k3.1-pro")?.reasoningEfforts).toEqual([
            "low",
            "high",
            "max",
        ]);
    });
});

describe("resolveByokModel (D4: curated + custom ids)", () => {
    test("returns the curated entry", () => {
        const model = resolveByokModel("xai:grok-4.7");
        expect(model?.custom).toBe(false);
        expect(model?.supportsTools).toBe(true);
    });

    test("custom ids are unpriced and tool-less", () => {
        const model = resolveByokModel("nvidia:meta/llama-9-400b-instruct");
        expect(model).toEqual({
            id: "nvidia:meta/llama-9-400b-instruct",
            provider: "nvidia",
            modelId: "meta/llama-9-400b-instruct",
            label: "meta/llama-9-400b-instruct",
            source: "custom",
            featured: false,
            supportsTools: false,
            custom: true,
        });
    });

    test("invalid ids, and unknown providers without a catalog, resolve to undefined", () => {
        expect(resolveByokModel("gpt-5.4")).toBeUndefined();
        expect(resolveByokModel("ollama:llama3")).toBeUndefined();
    });

    test("OpenRouter alias ids with a leading ~ parse", () => {
        expect(parseQualifiedModelId("openrouter:~anthropic/claude-sonnet-latest")).toEqual({
            provider: "openrouter",
            modelId: "~anthropic/claude-sonnet-latest",
        });
    });
});

describe("findChatModelPricing", () => {
    test("platform models bill in credits", () => {
        expect(findChatModelPricing("gpt-5.4")?.billing).toBe("credits");
        expect(findChatModelPricing("gpt-5.4-nano")?.billing).toBe("credits");
    });

    test("priced BYOK models bill through the provider", () => {
        expect(findChatModelPricing("xai:grok-4.7")).toEqual({
            provider: "xai",
            billing: "byok",
            pricing: { inputUsdPerMillionTokens: 2, outputUsdPerMillionTokens: 6 },
        });
        expect(findChatModelPricing("openai:gpt-5.4")?.billing).toBe("byok");
    });

    test("unpriced and unknown models are cost n/a", () => {
        expect(findChatModelPricing("nvidia:moonshotai/kimi-k3.1-pro")).toBeUndefined();
        expect(findChatModelPricing("openai:some-custom-model")).toBeUndefined();
        expect(findChatModelPricing("not-a-model")).toBeUndefined();
    });
});

describe("maker prefix on gateway models (OpenRouter, Vercel)", () => {
    test("labels get the maker; known names, then title case", async () => {
        const { labelWithMaker, makerName } = await import("./byok-models");
        expect(labelWithMaker("openrouter", "anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5")).toBe(
            "Anthropic: Claude Sonnet 5.5",
        );
        expect(labelWithMaker("openrouter", "~anthropic/claude-sonnet-latest", "Claude Sonnet Latest")).toBe(
            "Anthropic: Claude Sonnet Latest",
        );
        expect(labelWithMaker("vercel", "x-ai/grok-4.7", "Grok 4.7")).toBe("xAI: Grok 4.7");
        expect(makerName("aion-labs")).toBe("Aion Labs");
        expect(makerName("moonshotai")).toBe("Moonshot AI");
    });

    test("no double prefix; providers without maker/model ids untouched", async () => {
        const { labelWithMaker } = await import("./byok-models");
        expect(labelWithMaker("openrouter", "qwen/qwen3-coder", "Qwen: Qwen3 Coder")).toBe("Qwen: Qwen3 Coder");
        expect(labelWithMaker("nvidia", "moonshotai/kimi-k3.1-pro", "Kimi K3.1 Pro")).toBe("Moonshot AI: Kimi K3.1 Pro");
        expect(labelWithMaker("nvidia", "Z-ai/glm-5.3-flash", "GLM 5.3 Flash")).toBe("Z.ai: GLM 5.3 Flash");
        expect(labelWithMaker("groq", "openai/gpt-oss-120b", "GPT OSS 120B")).toBe("GPT OSS 120B");
        expect(labelWithMaker("openrouter", "no-slash-model", "Some Model")).toBe("Some Model");
    });

    test("featured overlay and catalog-only models are labelled the same way", () => {
        expect(resolveByokModel("openrouter:anthropic/claude-sonnet-5.5")?.label).toBe("Anthropic: Claude Sonnet 5.5");
    });
});

import { describe, expect, test } from "bun:test";

import { BYOK_MODELS, listProviderModels, resolveByokModel } from "./byok-models";
import {
    checkBaseUrl,
    indexCatalog,
    isCatalog,
    normalizeModelsDev,
    resolveAllowedPackage,
    stringifyCatalog,
} from "./catalog";
import { findChatModelPricing } from "./pricing";
import { deriveProvider, getAllProviderKeyEnvVars, resolveProvider } from "./providers";

const compat = (baseUrl: string, extra: Record<string, unknown> = {}) => ({
    "chat-completions": {
        base_url: baseUrl,
        sdk: { aisdk: "@ai-sdk/openai-compatible" },
        ...extra,
    },
});

function chatModel(id: string, overrides: Record<string, unknown> = {}) {
    return {
        id,
        type: "chat",
        name: id.toUpperCase(),
        release_date: "2026-10-01",
        modalities: { input: ["text", "image/png"], output: ["text"] },
        capabilities: { tools: { supported: true }, reasoning: { supported: false } },
        limit: { context: 128000, output: 8192 },
        cost: { text: { input: { price: 1, cache: { read: 0.1 } }, output: { price: 2 } } },
        api: compat("https://api.example.com/v1/"),
        ...overrides,
    };
}

const RAW = {
    acme: {
        id: "acme",
        name: "Acme AI",
        doc: "https://acme.example.com/docs",
        env: ["ACME_API_KEY"],
        models: {
            good: chatModel("good-model"),
            reasoner: chatModel("reasoner", {
                capabilities: {
                    tools: { supported: false },
                    reasoning: { supported: true, effort: ["low", "high", "BAD EFFORT"] },
                },
                api: compat("https://api.example.com/v1", {
                    compatibility: { reasoning_field: "reasoning_content" },
                }),
            }),
            deprecated: chatModel("old", { status: "deprecated" }),
            image: { ...chatModel("img"), type: "image" },
            badId: chatModel("bad id with spaces"),
            local: chatModel("local", { api: compat("http://127.0.0.1:1234/v1") }),
            ip: chatModel("ip", { api: compat("https://10.0.0.5/v1") }),
            template: chatModel("tpl", { api: compat("https://${ACME_HOST}/v1") }),
            unknownPkg: chatModel("pkg", {
                api: { "chat-completions": { base_url: "https://x.example.com", sdk: { aisdk: "evil-pkg" } } },
            }),
            noApi: chatModel("noapi", { api: undefined }),
            notObject: 42,
        },
    },
    openrouter: {
        id: "openrouter",
        name: "OpenRouter",
        env: ["OPENROUTER_API_KEY"],
        models: {
            alias: chatModel("~anthropic/claude-sonnet-latest", {
                api: {
                    "chat-completions": {
                        base_url: "https://openrouter.ai/api/v1",
                        sdk: { aisdk: "@openrouter/ai-sdk-provider" },
                    },
                },
            }),
        },
    },
    azure: {
        id: "azure",
        name: "Azure",
        env: ["AZURE_RESOURCE_NAME", "AZURE_API_KEY"],
        models: {
            gpt: chatModel("gpt-x", {
                recommended_api: "responses",
                api: {
                    "chat-completions": {
                        base_url: "https://${AZURE_RESOURCE_NAME}.openai.azure.com/openai/v1",
                        sdk: { aisdk: "@ai-sdk/azure" },
                    },
                    responses: {
                        base_url: "https://${AZURE_RESOURCE_NAME}.openai.azure.com/openai/v1",
                        sdk: { aisdk: "@ai-sdk/azure" },
                    },
                },
            }),
        },
    },
    google: {
        id: "google",
        name: "Google",
        env: ["GOOGLE_API_KEY"],
        models: {
            gemini: chatModel("gemini-x", {
                // Not allowlisted: falls back to the first allowed API.
                recommended_api: "interactions",
                api: {
                    interactions: {
                        base_url: "https://generativelanguage.googleapis.com/v1beta",
                        sdk: { aisdk: "@ai-sdk/google" },
                    },
                    "generate-content": {
                        base_url: "https://generativelanguage.googleapis.com/v1beta",
                        sdk: { aisdk: "@ai-sdk/google" },
                    },
                },
            }),
        },
    },
    nvidia: {
        id: "nvidia",
        name: "Nvidia",
        env: ["NVIDIA_API_KEY"],
        models: {
            kimi: chatModel("moonshotai/kimi-k3.1-pro", {
                cost: { text: { input: { price: 0 }, output: { price: 0 } } },
                api: compat("https://integrate.api.nvidia.com/v1"),
            }),
            ultra: chatModel("nvidia/nemotron-3-ultra-550b-a55b", {
                api: compat("https://integrate.api.nvidia.com/v1"),
            }),
        },
    },
    emptyProvider: { id: "empty", name: "Empty", env: [], models: { x: chatModel("x", { status: "deprecated" }) } },
    "Bad Provider": { id: "Bad Provider", name: "Bad", env: [], models: { x: chatModel("x") } },
    broken: "not an object",
};

const { catalog, stats } = normalizeModelsDev(RAW, { generatedAt: "2026-12-13T00:00:00.000Z" });
const index = indexCatalog(catalog);

describe("checkBaseUrl", () => {
    test("accepts public https hosts and trims the trailing slash", () => {
        expect(checkBaseUrl("https://api.openai.com/v1/", "openai")).toEqual({
            ok: true,
            url: "https://api.openai.com/v1",
        });
    });

    test.each([
        ["http://api.example.com/v1", "not-https"],
        ["https://user:pw@api.example.com", "credentials-in-url"],
        ["https://api.example.com:8443/v1", "non-default-port"],
        ["https://api.example.com/v1?x=1", "query-or-fragment"],
        ["https://127.0.0.1/v1", "ip-literal"],
        ["https://[::1]/v1", "ip-literal"],
        ["https://localhost/v1", "local-host"],
        ["https://intranet/v1", "local-host"],
        ["https://box.internal/v1", "private-suffix"],
        ["https://printer.local/v1", "private-suffix"],
        ["https://${HOST}/v1", "template-not-allowed"],
        ["not a url", "invalid-url"],
    ])("rejects %s", (url, reason) => {
        expect(checkBaseUrl(url, "acme")).toEqual({ ok: false, reason });
    });

    test("templates only for allowlisted providers and variables", () => {
        expect(checkBaseUrl("https://${AZURE_RESOURCE_NAME}.openai.azure.com/openai/v1", "azure").ok).toBe(true);
        expect(checkBaseUrl("https://bedrock-runtime.${AWS_REGION}.amazonaws.com", "amazon-bedrock").ok).toBe(true);
        // A variable that is the whole host (Vertex) is checked with a real-looking host.
        expect(
            checkBaseUrl(
                "https://${GOOGLE_VERTEX_ENDPOINT}/v1beta1/projects/${GOOGLE_VERTEX_PROJECT}/locations/${GOOGLE_VERTEX_LOCATION}/publishers/google",
                "google-vertex",
            ).ok,
        ).toBe(true);
        expect(checkBaseUrl("https://${AWS_REGION}.example.com", "azure")).toEqual({
            ok: false,
            reason: "template-variable-not-allowed",
        });
    });
});

describe("resolveAllowedPackage", () => {
    test("allowlist per protocol, with aliases", () => {
        expect(resolveAllowedPackage("chat-completions", "@ai-sdk/openai-compatible")).toBe(
            "@ai-sdk/openai-compatible",
        );
        expect(resolveAllowedPackage("chat-completions", "@openrouter/ai-sdk-provider")).toBe(
            "@ai-sdk/openai-compatible",
        );
        expect(resolveAllowedPackage("messages", "@ai-sdk/openai-compatible")).toBeUndefined();
        expect(resolveAllowedPackage("interactions", "@ai-sdk/google")).toBeUndefined();
        expect(resolveAllowedPackage("chat-completions", "evil-pkg")).toBeUndefined();
        expect(resolveAllowedPackage("chat-completions", undefined)).toBeUndefined();
    });
});

describe("normalizeModelsDev", () => {
    test("keeps usable providers sorted, drops bad and empty ones", () => {
        expect(catalog.providers.map((p) => p.id)).toEqual(["acme", "azure", "google", "nvidia", "openrouter"]);
        expect(stats.skipped["provider:bad-id"]).toBe(1);
        expect(stats.skipped["provider:not-object"]).toBe(1);
        expect(stats.skipped["provider:no-usable-models"]).toBe(1);
    });

    test("skips bad models with a counted reason, never throws", () => {
        const acme = index.provider("acme")!;
        expect(acme.models.map((m) => m.id)).toEqual(["good-model", "reasoner"]);
        expect(stats.skipped.deprecated).toBeGreaterThanOrEqual(1);
        expect(stats.skipped["bad-id"]).toBe(1);
        expect(stats.skipped["unsafe-url:ip-literal"]).toBe(1);
        expect(stats.skipped["unsafe-url:not-https"]).toBe(1);
        expect(stats.skipped["unsafe-url:template-not-allowed"]).toBe(1);
        expect(stats.skipped["no-allowed-api"]).toBe(1);
        expect(stats.skipped["no-api"]).toBe(1);
        expect(stats.skipped["not-object"]).toBe(1);
        expect(() => normalizeModelsDev(null)).not.toThrow();
        expect(normalizeModelsDev("garbage").catalog.providers).toEqual([]);
    });

    test("maps the fields we use", () => {
        const good = index.model("acme:good-model")!.model;
        expect(good).toEqual({
            id: "good-model",
            name: "GOOD-MODEL",
            releaseDate: "2026-10-01",
            tools: true,
            limit: { context: 128000, output: 8192 },
            vision: true,
            cost: { input: 1, output: 2, cacheRead: 0.1 },
            api: {
                protocol: "chat-completions",
                package: "@ai-sdk/openai-compatible",
                baseURL: "https://api.example.com/v1",
            },
        });

        const reasoner = index.model("acme:reasoner")!.model;
        expect(reasoner.tools).toBe(false);
        expect(reasoner.reasoning).toEqual({ efforts: ["low", "high"] });
        expect(reasoner.reasoningField).toBe("reasoning_content");
    });

    test("prefers recommended_api, else the first allowed API", () => {
        expect(index.model("azure:gpt-x")!.model.api.protocol).toBe("responses");
        expect(index.model("google:gemini-x")!.model.api.protocol).toBe("generate-content");
        expect(index.model("openrouter:~anthropic/claude-sonnet-latest")!.model.api.package).toBe(
            "@ai-sdk/openai-compatible",
        );
    });

    test("env names are kept, provider doc only when https", () => {
        expect(index.provider("acme")).toMatchObject({ env: ["ACME_API_KEY"], doc: "https://acme.example.com/docs" });
    });

    test("stringify round-trips and is a valid catalog", () => {
        const text = stringifyCatalog(catalog);
        const parsed = JSON.parse(text);
        expect(parsed).toEqual(catalog);
        expect(isCatalog(parsed)).toBe(true);
        expect(isCatalog({ ...parsed, schemaVersion: 2 })).toBe(false);
        expect(isCatalog({ providers: "x" })).toBe(false);
    });
});

describe("overlay on top of the catalog", () => {
    test("catalog model + overlay: overlay wins (NVIDIA Tier B stays tool-less)", () => {
        const ultra = resolveByokModel("nvidia:nvidia/nemotron-3-ultra-550b-a55b", index)!;
        expect(ultra.source).toBe("catalog");
        expect(ultra.featured).toBe(true);
        expect(ultra.supportsTools).toBe(false); // catalog says true; overlay says false
        expect(ultra.bodyExtras).toEqual({
            chat_template_kwargs: { enable_thinking: true, force_nonempty_content: true },
        });
        expect(ultra.api?.baseURL).toBe("https://integrate.api.nvidia.com/v1");
    });

    test("zero catalog price means cost n/a", () => {
        expect(resolveByokModel("nvidia:moonshotai/kimi-k3.1-pro", index)?.pricing).toBeUndefined();
        expect(findChatModelPricing("nvidia:moonshotai/kimi-k3.1-pro", index)).toBeUndefined();
    });

    test("uncurated catalog models resolve with catalog data", () => {
        const good = resolveByokModel("acme:good-model", index)!;
        expect(good).toMatchObject({
            source: "catalog",
            featured: false,
            supportsTools: true,
            pricing: { inputUsdPerMillionTokens: 1, outputUsdPerMillionTokens: 2 },
            contextWindow: 128000,
        });
        expect(findChatModelPricing("acme:good-model", index)?.billing).toBe("byok");
    });

    test("curated models missing from the catalog still resolve", () => {
        expect(resolveByokModel("xai:grok-4.7", index)?.source).toBe("curated");
    });

    test("custom ids need a provider the catalog knows", () => {
        expect(resolveByokModel("acme:brand-new", index)?.source).toBe("custom");
        expect(resolveByokModel("nobody:model", index)).toBeUndefined();
    });

    test("listProviderModels: featured first, curated extras included", () => {
        const nvidia = listProviderModels("nvidia", index);
        expect(nvidia[0]!.featured).toBe(true);
        // Overlay has 13 NVIDIA models; the catalog fixture has 2 of them.
        expect(nvidia.length).toBe(BYOK_MODELS.filter((m) => m.provider === "nvidia").length);
    });
});

describe("deriveProvider", () => {
    test("uncurated provider: defaults from models.dev", () => {
        const acme = deriveProvider(index.provider("acme")!);
        expect(acme).toMatchObject({
            id: "acme",
            label: "Acme AI",
            kind: "openai-compatible",
            baseURL: "https://api.example.com/v1",
            keyPageUrl: "https://acme.example.com/docs",
            keyCheck: { url: "https://api.example.com/v1/models", auth: "bearer", verified: false },
            envVars: ["ACME_API_KEY"],
        });
        expect(acme.curated).toBeUndefined();
    });

    test("curated provider: overlay data, env names merged", () => {
        const nvidia = deriveProvider(index.provider("nvidia")!);
        expect(nvidia.curated).toBe(true);
        expect(nvidia.keyCheck?.verified).toBe(true);
        expect(nvidia.envVars).toContain("NVIDIA_API_KEY");
    });

    test("templated provider asks for the template fields, not secrets in env", () => {
        const azure = deriveProvider(index.provider("azure")!);
        expect(azure.credentialFields.map((f) => f.name)).toEqual(["apiKey", "resourceName"]);
        expect(azure.envVars).not.toContain("AZURE_RESOURCE_NAME");
    });

    test("resolveProvider and env scrubbing include catalog providers", () => {
        expect(resolveProvider("acme", index)?.label).toBe("Acme AI");
        expect(resolveProvider("acme")).toBeUndefined();
        expect(getAllProviderKeyEnvVars(index)).toContain("ACME_API_KEY");
        expect(getAllProviderKeyEnvVars(index)).toContain("CLEOCODE_ACME_API_KEY");
    });
});

import { afterEach, describe, expect, test } from "bun:test";
import { generateText, streamText } from "ai";

import { BYOK_MODELS, resolveByokModel, type CatalogIndex, type ProviderCredential } from "@CleoCode/shared";

import { ByokRequestError, fillBaseUrl, nvcfFetch, providerOptionsName, resolveByokChatModel } from "./byok";
import { getCatalogIndex } from "./catalog";

type Captured = { url: string; headers: Headers; body: unknown; redirect?: RequestRedirect };

/** Records each request and answers 401, so no real provider is ever called. */
function recordingFetch() {
    const calls: Captured[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        let body: unknown;
        const text = await request.text();
        try {
            body = text ? JSON.parse(text) : undefined;
        } catch {
            body = text;
        }
        calls.push({ url: request.url, headers: request.headers, body, redirect: init?.redirect });
        return new Response(JSON.stringify({ error: { message: "nope" } }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
        });
    }) as typeof fetch;
    return { calls, fetchImpl };
}

async function captureRequest(modelId: string, credential: ProviderCredential, catalog?: CatalogIndex) {
    const { calls, fetchImpl } = recordingFetch();
    const resolved = resolveByokChatModel(modelId, credential, { fetch: fetchImpl, catalog });
    await generateText({
        model: resolved.model,
        prompt: "hi",
        maxRetries: 0,
        providerOptions: resolved.providerOptions,
    }).catch(() => undefined);
    expect(calls.length).toBeGreaterThan(0);
    return { request: calls[0]!, resolved };
}

const KEY = "test-user-key-1234567890";

function catalogModel(provider: string, pkg: string, protocol?: string): string {
    const entry = getCatalogIndex()
        .provider(provider)
        ?.models.find((model) => model.api.package === pkg && (!protocol || model.api.protocol === protocol));
    if (!entry) throw new Error(`no ${pkg} model for ${provider} in the snapshot`);
    return `${provider}:${entry.id}`;
}

const savedEnv = { ...process.env };
afterEach(() => {
    process.env = { ...savedEnv };
});

describe("resolveByokChatModel: provider dispatch", () => {
    test("OpenAI (custom id → provider's usual API: responses), bearer auth, never the server key", async () => {
        process.env.OPENAI_API_KEY = "server-platform-key";
        const { request } = await captureRequest("openai:my-custom-model", { provider: "openai", apiKey: KEY });
        expect(request.url).toBe("https://api.openai.com/v1/responses");
        expect(request.headers.get("authorization")).toBe(`Bearer ${KEY}`);
        expect(request.redirect).toBe("error");
    });

    test("Anthropic: x-api-key with the user's key even when ANTHROPIC_API_KEY is set", async () => {
        process.env.ANTHROPIC_API_KEY = "server-platform-key";
        const { request } = await captureRequest("anthropic:claude-test", { provider: "anthropic", apiKey: KEY });
        expect(request.url).toBe("https://api.anthropic.com/v1/messages");
        expect(request.headers.get("x-api-key")).toBe(KEY);
    });

    test("Google: generateContent with x-goog-api-key", async () => {
        const { request } = await captureRequest("google:gemini-test", { provider: "google", apiKey: KEY });
        expect(request.url).toBe(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent",
        );
        expect(request.headers.get("x-goog-api-key")).toBe(KEY);
    });

    test("NVIDIA Tier B: chat_template_kwargs in the body, no tools flag", async () => {
        const { request, resolved } = await captureRequest("nvidia:nvidia/nemotron-3-ultra-550b-a55b", {
            provider: "nvidia",
            apiKey: KEY,
        });
        expect(request.url).toBe("https://integrate.api.nvidia.com/v1/chat/completions");
        expect(request.headers.get("authorization")).toBe(`Bearer ${KEY}`);
        expect((request.body as Record<string, unknown>).chat_template_kwargs).toEqual({
            enable_thinking: true,
            force_nonempty_content: true,
        });
        expect(resolved.supportsTools).toBe(false);
    });

    test("NVIDIA streamUsage:false models never send stream_options", async () => {
        const nvidia = getCatalogIndex().provider("nvidia")!;
        const { calls, fetchImpl } = recordingFetch();
        const ultra = resolveByokChatModel(
            "nvidia:nvidia/nemotron-3-ultra-550b-a55b",
            { provider: "nvidia", apiKey: KEY },
            { fetch: fetchImpl },
        );
        const result = streamText({ model: ultra.model, prompt: "hi", maxRetries: 0, onError: () => {} });
        await result.consumeStream();
        expect(nvidia).toBeDefined();
        expect((calls[0]!.body as Record<string, unknown>).stream_options).toBeUndefined();
    });

    test("openai-compatible proxy: catalog base URL", async () => {
        const proxy = getCatalogIndex().catalog.providers.find(
            (provider) =>
                provider.id !== "nvidia" &&
                provider.models.some((model) => model.api.package === "@ai-sdk/openai-compatible" && !model.api.baseURL.includes("${")),
        )!;
        const model = proxy.models.find((m) => m.api.package === "@ai-sdk/openai-compatible")!;
        const { request } = await captureRequest(`${proxy.id}:${model.id}`, { provider: proxy.id, apiKey: KEY });
        expect(request.url).toBe(`${model.api.baseURL}/chat/completions`);
        expect(request.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    });

    test("Azure: resource name from the credential, api-key header", async () => {
        const id = catalogModel("azure", "@ai-sdk/azure", "responses");
        const { request } = await captureRequest(id, { provider: "azure", apiKey: KEY, resourceName: "my-resource" });
        expect(request.url.startsWith("https://my-resource.openai.azure.com/openai/v1/responses")).toBe(true);
        expect(request.headers.get("api-key")).toBe(KEY);
    });

    test("Amazon Bedrock: region from the credential, bearer key (never AWS env creds)", async () => {
        process.env.AWS_ACCESS_KEY_ID = "AKIASERVERKEY";
        process.env.AWS_SECRET_ACCESS_KEY = "server-secret";
        const id = catalogModel("amazon-bedrock", "@ai-sdk/amazon-bedrock");
        const { request } = await captureRequest(id, { provider: "amazon-bedrock", apiKey: KEY, region: "eu-central-1" });
        expect(new URL(request.url).host).toBe("bedrock-runtime.eu-central-1.amazonaws.com");
        expect(request.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    });

    test("Vertex express mode: Gemini on the global endpoint with the key, never ADC or a project", async () => {
        process.env.GOOGLE_APPLICATION_CREDENTIALS = "/nonexistent/adc.json";
        process.env.GOOGLE_VERTEX_PROJECT = "server-project";
        const { request } = await captureRequest(catalogModel("google-vertex", "@ai-sdk/google-vertex"), {
            provider: "google-vertex",
            apiKey: KEY,
        });
        expect(request.url).toStartWith("https://aiplatform.googleapis.com/v1/publishers/google/models/");
        expect(request.url).not.toContain("server-project");
        expect(request.headers.get("x-goog-api-key")).toBe(KEY);
    });

    test("Vertex: only express-mode Gemini is in the catalog (OAuth-only routes dropped)", () => {
        const vertex = getCatalogIndex().provider("google-vertex")!;
        expect(vertex.models.length).toBeGreaterThan(0);
        expect(new Set(vertex.models.map((model) => model.api.package))).toEqual(new Set(["@ai-sdk/google-vertex"]));
    });

    test("OpenRouter: catalog URL, bearer key, CleoCode app title, usage requested", async () => {
        process.env.OPENROUTER_API_KEY = "sk-or-server-key-should-not-be-used";
        const { request } = await captureRequest("openrouter:anthropic/claude-sonnet-5.5", {
            provider: "openrouter",
            apiKey: KEY,
        });
        expect(request.url).toBe("https://openrouter.ai/api/v1/chat/completions");
        expect(request.headers.get("authorization")).toBe(`Bearer ${KEY}`);
        expect(request.headers.get("x-title")).toBe("CleoCode");
        expect(request.body).toMatchObject({ model: "anthropic/claude-sonnet-5.5" });
    });

    test("OpenRouter featured models: all in the catalog, tool-capable and priced", () => {
        const featured = BYOK_MODELS.filter((model) => model.provider === "openrouter");
        expect(featured.length).toBeGreaterThanOrEqual(10);
        for (const model of featured) {
            const resolved = resolveByokModel(model.id, getCatalogIndex());
            expect(resolved?.source).toBe("catalog"); // a real catalog entry, not overlay-only
            expect(resolved?.supportsTools).toBe(true);
            expect(resolved?.pricing?.inputUsdPerMillionTokens).toBeGreaterThan(0);
        }
    });

    test("Vercel gateway: the package's own URL, not the catalog's /v1", async () => {
        const id = catalogModel("vercel", "@ai-sdk/gateway");
        const { request } = await captureRequest(id, { provider: "vercel", apiKey: KEY });
        expect(new URL(request.url).host).toBe("ai-gateway.vercel.sh");
        expect(new URL(request.url).pathname.startsWith("/v1")).toBe(false);
    });

    test("Mistral (home provider): package default URL", async () => {
        const { request } = await captureRequest("mistral:mistral-small-latest", { provider: "mistral", apiKey: KEY });
        expect(request.url).toBe("https://api.mistral.ai/v1/chat/completions");
    });
});

describe("resolveByokChatModel: refusals before any provider call", () => {
    const expectCode = (fn: () => unknown, code: string) => {
        try {
            fn();
        } catch (error) {
            expect(error).toBeInstanceOf(ByokRequestError);
            expect((error as ByokRequestError).code).toBe(code as ByokRequestError["code"]);
            return;
        }
        throw new Error("expected a ByokRequestError");
    };

    test("unknown model / provider", () => {
        expectCode(() => resolveByokChatModel("nobody:model", { provider: "nobody", apiKey: KEY }), "byok_unknown_model");
        expectCode(() => resolveByokChatModel("gpt-5.4", { provider: "openai", apiKey: KEY }), "byok_unknown_model");
    });

    test("key for another provider", () => {
        expectCode(
            () => resolveByokChatModel("anthropic:claude-test", { provider: "openai", apiKey: KEY }),
            "byok_credential_mismatch",
        );
    });

    test("missing Bedrock region / Azure resource name", () => {
        expectCode(
            () => resolveByokChatModel(catalogModel("amazon-bedrock", "@ai-sdk/amazon-bedrock"), { provider: "amazon-bedrock", apiKey: KEY }),
            "byok_credential_incomplete",
        );
        expectCode(
            () => resolveByokChatModel(catalogModel("azure", "@ai-sdk/azure"), { provider: "azure", apiKey: KEY }),
            "byok_credential_incomplete",
        );
    });
});

describe("fillBaseUrl", () => {
    const credential: ProviderCredential = { provider: "azure", apiKey: KEY, resourceName: "my-res" };

    test("fills allowed variables and re-validates", () => {
        expect(fillBaseUrl("https://${AZURE_RESOURCE_NAME}.services.ai.azure.com/models", "azure", credential)).toBe(
            "https://my-res.services.ai.azure.com/models",
        );
        expect(
            fillBaseUrl(
                "https://${GOOGLE_VERTEX_ENDPOINT}/v1/projects/${GOOGLE_VERTEX_PROJECT}/locations/${GOOGLE_VERTEX_LOCATION}",
                "google-vertex",
                { provider: "google-vertex", apiKey: KEY, project: "my-project-1", location: "us-central1" },
            ),
        ).toBe("https://us-central1-aiplatform.googleapis.com/v1/projects/my-project-1/locations/us-central1");
    });

    test("rejects values that would change the host", () => {
        expect(() =>
            fillBaseUrl("https://${AZURE_RESOURCE_NAME}.openai.azure.com", "azure", {
                ...credential,
                resourceName: "evil.com#",
            }),
        ).toThrow(ByokRequestError);
        expect(() =>
            fillBaseUrl("https://${AZURE_RESOURCE_NAME}.openai.azure.com", "azure", { provider: "azure", apiKey: KEY }),
        ).toThrow(/resourceName/);
    });
});

describe("nvcfFetch", () => {
    test("polls /v1/status/{id} on 202 until done", async () => {
        const seen: string[] = [];
        let polls = 0;
        const base = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            seen.push(`${init?.method ?? "POST"} ${url} ${new Headers(init?.headers).get("authorization") ?? ""}`);
            if (url.endsWith("/chat/completions")) {
                return new Response(null, { status: 202, headers: { "NVCF-REQID": "abc-123" } });
            }
            polls += 1;
            return polls < 2 ? new Response(null, { status: 202 }) : new Response("{}", { status: 200 });
        }) as typeof fetch;

        const response = await nvcfFetch(KEY, base, { intervalMs: 1, timeoutMs: 1_000 })(
            "https://integrate.api.nvidia.com/v1/chat/completions",
            { method: "POST" },
        );
        expect(response.status).toBe(200);
        expect(seen.slice(1)).toEqual([
            `GET https://integrate.api.nvidia.com/v1/status/abc-123 Bearer ${KEY}`,
            `GET https://integrate.api.nvidia.com/v1/status/abc-123 Bearer ${KEY}`,
        ]);
    });

    test("ignores a malformed request id and times out to 504", async () => {
        const bad = (async () =>
            new Response(null, { status: 202, headers: { "NVCF-REQID": "../../etc" } })) as unknown as typeof fetch;
        expect((await nvcfFetch(KEY, bad)("https://x.example.com", {})).status).toBe(202);

        const forever = (async () =>
            new Response(null, { status: 202, headers: { "NVCF-REQID": "abc" } })) as unknown as typeof fetch;
        const response = await nvcfFetch(KEY, forever, { intervalMs: 1, timeoutMs: 20 })("https://x.example.com", {});
        expect(response.status).toBe(504);
    });
});

test("providerOptionsName keeps dotted ids whole", () => {
    expect(providerOptionsName("wafer.ai")).toBe("wafer-ai");
    expect(providerOptionsName("nvidia")).toBe("nvidia");
});

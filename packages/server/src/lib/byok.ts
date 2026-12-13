/**
 * Per-request provider factory for bring-your-own-key models (BYOK Phase 2.2/2.3).
 *
 * The user's key arrives with the request (lib/byok-credential), is used to
 * build a provider instance for that request only, and is never stored.
 *
 * Dispatch is on the catalog model's (protocol, package) pair, which the
 * normalizer already limited to ALLOWED_PACKAGES. Rules that keep the server's
 * own credentials and network out of reach:
 * - Every factory gets an explicit, validated, non-empty apiKey. Most packages
 *   fall back to env vars (ANTHROPIC_API_KEY, AWS_*, Google ADC) when apiKey is
 *   missing, which would bill the platform's account.
 * - Base URLs come only from the catalog (already https/public-host checked);
 *   template variables are filled from regex-validated credential fields and
 *   the result is checked again.
 * - Redirects are refused, so a provider can't bounce the key elsewhere.
 */
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createAzure } from "@ai-sdk/azure";
import { createCerebras } from "@ai-sdk/cerebras";
import { createCohere } from "@ai-sdk/cohere";
import { createDeepInfra } from "@ai-sdk/deepinfra";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createFireworks } from "@ai-sdk/fireworks";
import { createGateway } from "@ai-sdk/gateway";
import { createGoogle } from "@ai-sdk/google";
import { createGoogleVertex } from "@ai-sdk/google-vertex";
import { createGroq } from "@ai-sdk/groq";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createPerplexity } from "@ai-sdk/perplexity";
import type { ProviderOptions } from "@ai-sdk/provider-utils";
import { createTogetherAI } from "@ai-sdk/togetherai";
import { createXai } from "@ai-sdk/xai";
import type { LanguageModel } from "ai";

import {
    TEMPLATE_VARIABLES,
    checkBaseUrl,
    parseQualifiedModelId,
    resolveByokModel,
    type CatalogApi,
    type CatalogIndex,
    type CatalogProvider,
    type ProviderCredential,
    type ResolvedByokModel,
} from "@CleoCode/shared";

import { getCatalogIndex } from "./catalog";

export type ByokErrorCode =
    | "byok_unknown_model"
    | "byok_credential_mismatch"
    | "byok_credential_incomplete"
    | "byok_unsupported_api";

/** A request problem found before any provider call (maps to HTTP 422). */
export class ByokRequestError extends Error {
    constructor(
        readonly code: ByokErrorCode,
        message: string,
    ) {
        super(message);
        this.name = "ByokRequestError";
    }
}

export type ResolvedByokChatModel = {
    model: LanguageModel;
    provider: string;
    modelId: string;
    providerOptions?: ProviderOptions;
    supportsTools: boolean;
    info: ResolvedByokModel;
};

type FetchFn = typeof fetch;

const NVIDIA_STATUS_URL = "https://integrate.api.nvidia.com/v1/status";
const NVCF_POLL_INTERVAL_MS = 1_000;
const NVCF_POLL_TIMEOUT_MS = 60_000;

/**
 * Packages that are the native client of one provider. For that provider the
 * package's built-in URL is used (catalog URLs sometimes follow a different
 * path convention, e.g. Vercel's `/v1` vs the gateway package's own path);
 * for any other provider (a proxy using the same wire format) the catalog URL
 * is passed.
 */
const PACKAGE_HOME_PROVIDER: Readonly<Record<string, string>> = {
    "@ai-sdk/openai": "openai",
    "@ai-sdk/anthropic": "anthropic",
    "@ai-sdk/google": "google",
    // Express mode: the SDK's own global endpoint, no project/location.
    "@ai-sdk/google-vertex": "google-vertex",
    "@ai-sdk/mistral": "mistral",
    "@ai-sdk/xai": "xai",
    "@ai-sdk/groq": "groq",
    "@ai-sdk/deepseek": "deepseek",
    "@ai-sdk/togetherai": "togetherai",
    "@ai-sdk/deepinfra": "deepinfra",
    "@ai-sdk/cerebras": "cerebras",
    "@ai-sdk/fireworks": "fireworks-ai",
    "@ai-sdk/perplexity": "perplexity",
    "@ai-sdk/cohere": "cohere",
    "@ai-sdk/gateway": "vercel",
};

const TEMPLATE_CREDENTIAL_FIELD: Readonly<Record<string, keyof ProviderCredential>> = {
    AZURE_RESOURCE_NAME: "resourceName",
    AWS_REGION: "region",
    GOOGLE_VERTEX_PROJECT: "project",
    GOOGLE_VERTEX_LOCATION: "location",
};

function vertexEndpoint(location: string): string {
    if (location === "global") return "aiplatform.googleapis.com";
    return `${location}-aiplatform.googleapis.com`;
}

/** Fill `${VAR}` from validated credential fields; re-check the final URL. */
export function fillBaseUrl(baseURL: string, providerId: string, credential: ProviderCredential): string {
    if (!baseURL.includes("${")) return baseURL;

    const allowed = TEMPLATE_VARIABLES[providerId] ?? {};
    const filled = baseURL.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_match, variable: string) => {
        const pattern = allowed[variable];
        let value: string | undefined;
        if (variable === "GOOGLE_VERTEX_ENDPOINT") {
            value = credential.location ? vertexEndpoint(credential.location) : undefined;
        } else {
            const field = TEMPLATE_CREDENTIAL_FIELD[variable];
            value = field ? (credential[field] as string | undefined) : undefined;
        }
        if (!value) {
            throw new ByokRequestError(
                "byok_credential_incomplete",
                `This provider needs ${TEMPLATE_CREDENTIAL_FIELD[variable] ?? variable}. Run /keys to add it.`,
            );
        }
        if (!pattern || !pattern.test(value)) {
            throw new ByokRequestError("byok_credential_incomplete", `Invalid value for ${variable}.`);
        }
        return value;
    });

    const checked = checkBaseUrl(filled, providerId);
    if (!checked.ok || checked.url.includes("${")) {
        throw new ByokRequestError("byok_unsupported_api", "Provider URL failed validation.");
    }
    return checked.url;
}

/** Refuse redirects: a 3xx could forward the Authorization header elsewhere. */
export function noRedirectFetch(base: FetchFn = fetch): FetchFn {
    return ((input: Parameters<FetchFn>[0], init?: Parameters<FetchFn>[1]) =>
        base(input, { ...init, redirect: "error" })) as FetchFn;
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
            "abort",
            () => {
                clearTimeout(timer);
                reject(signal.reason);
            },
            { once: true },
        );
    });
}

/**
 * NVIDIA NVCF: a 202 with `NVCF-REQID` means "still running"; poll
 * `/v1/status/{id}` with the same key until it isn't 202 (research §3.4).
 */
export function nvcfFetch(apiKey: string, base: FetchFn, options = { intervalMs: NVCF_POLL_INTERVAL_MS, timeoutMs: NVCF_POLL_TIMEOUT_MS }): FetchFn {
    return (async (input: Parameters<FetchFn>[0], init?: Parameters<FetchFn>[1]) => {
        const response = await base(input, init);
        if (response.status !== 202) return response;

        const requestId = response.headers.get("nvcf-reqid");
        if (!requestId || !/^[A-Za-z0-9-]{1,128}$/.test(requestId)) return response;

        const deadline = Date.now() + options.timeoutMs;
        while (Date.now() < deadline) {
            await sleep(options.intervalMs, init?.signal);
            const poll = await base(`${NVIDIA_STATUS_URL}/${requestId}`, {
                method: "GET",
                headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
                signal: init?.signal,
            });
            if (poll.status !== 202) return poll;
        }
        return new Response(
            JSON.stringify({ error: { message: "NVIDIA did not finish the request within 60 seconds." } }),
            { status: 504, headers: { "Content-Type": "application/json" } },
        );
    }) as FetchFn;
}

/** openai-compatible cuts the provider name at the first "."; keep ids like `wafer.ai` intact. */
export function providerOptionsName(providerId: string): string {
    return providerId.replace(/[^A-Za-z0-9_-]/g, "-");
}

function mostCommonApi(provider: CatalogProvider): CatalogApi | undefined {
    const counts = new Map<string, { api: CatalogApi; count: number }>();
    for (const model of provider.models) {
        const key = `${model.api.protocol} ${model.api.package} ${model.api.baseURL}`;
        const entry = counts.get(key) ?? { api: model.api, count: 0 };
        entry.count += 1;
        counts.set(key, entry);
    }
    return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.api;
}

/** The API to call: the model's own, else (custom or curated-only ids) the provider's usual one. */
function pickApi(info: ResolvedByokModel, catalog: CatalogIndex): CatalogApi {
    if (info.api) return info.api;
    const provider = catalog.provider(info.provider);
    const api = provider ? mostCommonApi(provider) : undefined;
    if (!api) {
        throw new ByokRequestError("byok_unknown_model", `Unknown provider: ${info.provider}.`);
    }
    return api;
}

function stripReasoningFromHistory(body: Record<string, unknown>): Record<string, unknown> {
    if (!Array.isArray(body.messages)) return body;
    return {
        ...body,
        messages: body.messages.map((message) => {
            if (!message || typeof message !== "object" || !("reasoning_content" in message)) return message;
            const { reasoning_content: _dropped, ...rest } = message as Record<string, unknown>;
            return rest;
        }),
    };
}

function buildModel(
    info: ResolvedByokModel,
    api: CatalogApi,
    credential: ProviderCredential,
    baseFetch: FetchFn,
): { model: LanguageModel; providerOptions?: ProviderOptions } {
    const apiKey = credential.apiKey;
    if (!apiKey) throw new ByokRequestError("byok_credential_incomplete", "No API key was sent.");

    const providerId = info.provider;
    const modelId = info.modelId;
    const fetch = noRedirectFetch(baseFetch);
    const ownsUrl = PACKAGE_HOME_PROVIDER[api.package] === providerId;
    const baseURL = ownsUrl ? undefined : fillBaseUrl(api.baseURL, providerId, credential);

    switch (api.package) {
        case "@ai-sdk/openai-compatible": {
            const name = providerOptionsName(providerId);
            const provider = createOpenAICompatible({
                name,
                apiKey,
                baseURL: fillBaseUrl(api.baseURL, providerId, credential),
                includeUsage: info.streamUsage ?? true,
                // OpenRouter app attribution (optional; no user data).
                ...(providerId === "openrouter" ? { headers: { "X-Title": "CleoCode" } } : {}),
                fetch: providerId === "nvidia" ? nvcfFetch(apiKey, fetch) : fetch,
                ...(info.preserveReasoning === false ? { transformRequestBody: stripReasoningFromHistory } : {}),
            });
            return {
                model: provider.chatModel(modelId),
                ...(info.bodyExtras ? { providerOptions: { [name]: { ...info.bodyExtras } } as ProviderOptions } : {}),
            };
        }
        case "@ai-sdk/openai": {
            const provider = createOpenAI({ apiKey, baseURL, fetch });
            return { model: api.protocol === "responses" ? provider.responses(modelId) : provider.chat(modelId) };
        }
        case "@ai-sdk/azure": {
            if (!credential.resourceName) {
                throw new ByokRequestError("byok_credential_incomplete", "Azure needs a resource name. Run /keys to add it.");
            }
            const provider = createAzure({ apiKey, resourceName: credential.resourceName, fetch });
            return { model: api.protocol === "responses" ? provider.responses(modelId) : provider.chat(modelId) };
        }
        case "@ai-sdk/anthropic":
            return { model: createAnthropic({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/google":
            return { model: createGoogle({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/google-vertex":
            // Express mode (API key); never ADC.
            return { model: createGoogleVertex({ apiKey, fetch })(modelId) };
        case "@ai-sdk/amazon-bedrock": {
            if (!credential.region) {
                throw new ByokRequestError("byok_credential_incomplete", "Amazon Bedrock needs a region. Run /keys to add it.");
            }
            return { model: createAmazonBedrock({ apiKey, region: credential.region, fetch })(modelId) };
        }
        case "@ai-sdk/xai":
            return { model: createXai({ apiKey, baseURL, fetch }).responses(modelId) };
        case "@ai-sdk/mistral":
            return { model: createMistral({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/groq":
            return { model: createGroq({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/deepseek":
            return { model: createDeepSeek({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/togetherai":
            return { model: createTogetherAI({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/deepinfra":
            return { model: createDeepInfra({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/cerebras":
            return { model: createCerebras({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/fireworks":
            return { model: createFireworks({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/perplexity":
            return { model: createPerplexity({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/cohere":
            return { model: createCohere({ apiKey, baseURL, fetch })(modelId) };
        case "@ai-sdk/gateway":
            return { model: createGateway({ apiKey, baseURL, fetch })(modelId) };
        default:
            throw new ByokRequestError("byok_unsupported_api", `Unsupported provider package: ${api.package}.`);
    }
}

/** Is `id` a BYOK model the server can resolve (syntax + catalog/overlay)? */
export function isKnownByokModel(id: string, catalog: CatalogIndex = getCatalogIndex()): boolean {
    return resolveByokModel(id, catalog) !== undefined;
}

/**
 * Resolve `provider:modelId` + the request's credential into a ready model.
 * Throws ByokRequestError for anything wrong before a provider is contacted.
 */
export function resolveByokChatModel(
    qualifiedId: string,
    credential: ProviderCredential,
    options: { catalog?: CatalogIndex; fetch?: FetchFn } = {},
): ResolvedByokChatModel {
    const catalog = options.catalog ?? getCatalogIndex();
    const parsed = parseQualifiedModelId(qualifiedId);
    const info = parsed ? resolveByokModel(qualifiedId, catalog) : undefined;
    if (!parsed || !info) {
        throw new ByokRequestError("byok_unknown_model", `Unknown model: ${qualifiedId}.`);
    }
    if (credential.provider !== info.provider) {
        throw new ByokRequestError(
            "byok_credential_mismatch",
            `The key sent is for ${credential.provider}, but the model is from ${info.provider}.`,
        );
    }

    const api = pickApi(info, catalog);
    const built = buildModel(info, api, credential, options.fetch ?? fetch);
    return {
        model: built.model,
        provider: info.provider,
        modelId: info.modelId,
        providerOptions: built.providerOptions,
        supportsTools: info.supportsTools,
        info,
    };
}

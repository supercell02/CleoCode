/**
 * Bring-your-own-key providers (plan: incoming features/bring-your-own-key.md).
 *
 * The full provider list comes from the models.dev catalog (catalog.ts). This
 * file is the CleoCode overlay for the curated providers: verified key checks,
 * key pages, key prefixes and env var names. `deriveProvider()` merges the
 * two, and builds sensible defaults for every other catalog provider.
 *
 * Ids are models.dev provider ids. Pure data + pure functions; no I/O.
 * `keyCheck.verified` is true when the endpoint was confirmed against the
 * provider's official docs.
 */

import {
    TEMPLATE_VARIABLES,
    isValidProviderId,
    type CatalogIndex,
    type CatalogProvider,
} from "./catalog";

/** Providers with hand-checked overlay data (models.dev ids). */
export const PROVIDER_IDS = [
    // Tier 1
    "openai",
    "anthropic",
    "google",
    "nvidia",
    "xai",
    "mistral",
    "groq",
    "deepseek",
    "openrouter",
    // Tier 2
    "togetherai",
    "fireworks-ai",
    "cerebras",
    "deepinfra",
    "moonshotai",
    "alibaba",
    "cohere",
    "perplexity",
    "huggingface",
    "baseten",
    "minimax",
    "zai",
    "meta",
    "azure",
    "amazon-bedrock",
    "google-vertex",
    "vercel",
] as const;

/** A provider with curated overlay data. */
export type CuratedProviderId = (typeof PROVIDER_IDS)[number];

/** Any models.dev provider id (validated against the catalog at runtime). */
export type ProviderId = string;

export type ProviderTier = 1 | 2;

/** How the server builds the provider: a dedicated `@ai-sdk/*` package or `@ai-sdk/openai-compatible`. */
export type ProviderKind = "native" | "openai-compatible";

export type CredentialFieldName = "apiKey" | "region" | "resourceName" | "project" | "location";

export type CredentialField = {
    name: CredentialFieldName;
    label: string;
    /** The catalog base-URL template variable this field fills, e.g. `AWS_REGION`. */
    templateVar?: string;
    /** Secret values are masked in the UI and stored in the OS keychain. */
    secret: boolean;
    pattern: RegExp;
};

export type KeyCheckAuth = "bearer" | "x-api-key" | "x-goog-api-key" | "api-key";

export type KeyCheck = {
    method: "GET" | "POST";
    /** JSON body for POST checks. */
    body?: string;
    /**
     * Extra HTTP statuses that mean "key accepted" (besides 2xx), for checks
     * that send a deliberately invalid request to avoid spending tokens.
     */
    acceptedStatuses?: readonly number[];
    /** May contain `${VAR}` for a credential field's `templateVar` (filled from validated values). */
    url: string;
    auth: KeyCheckAuth;
    headers?: Readonly<Record<string, string>>;
    verified: boolean;
};

export type ProviderDefinition = {
    id: ProviderId;
    /** True when the overlay below has hand-checked data for this provider. */
    curated?: boolean;
    label: string;
    tier: ProviderTier;
    kind: ProviderKind;
    /** npm package the server uses to build this provider. */
    sdkPackage: string;
    /** Fixed base URL for openai-compatible providers. Never user-supplied (SSRF). */
    baseURL?: string;
    credentialFields: readonly CredentialField[];
    /** Typical key prefix; a mismatch only warns, it never rejects. */
    keyPrefixHint?: string;
    /** Where the user creates a key. */
    keyPageUrl: string;
    /** Zero-token request that proves a key works. Absent: validated on first chat request. */
    keyCheck?: KeyCheck;
    /**
     * OpenAI-style `GET …/models` list (bearer auth), used to warn about custom
     * model ids. Defaults to the key check URL when that is a GET `/models`.
     */
    modelsUrl?: string;
    /**
     * Environment variables that hold this provider's key in common tooling.
     * The CLI strips them from the `bash` tool's child environment.
     */
    envVars: readonly string[];
};

/** Printable ASCII without spaces; generous length bounds for every provider. */
export const API_KEY_PATTERN = /^[\x21-\x7E]{8,512}$/;
/** AWS region, e.g. `us-east-1`, `eu-central-2`, `us-gov-west-1`. */
export const AWS_REGION_PATTERN = TEMPLATE_VARIABLES["amazon-bedrock"]!.AWS_REGION!;
/** Azure resource name: 2-64 lowercase letters, digits or hyphens; becomes a subdomain. */
export const AZURE_RESOURCE_NAME_PATTERN = TEMPLATE_VARIABLES.azure!.AZURE_RESOURCE_NAME!;
/** Google Cloud project id. */
export const GCP_PROJECT_PATTERN = TEMPLATE_VARIABLES["google-vertex"]!.GOOGLE_VERTEX_PROJECT!;
/** Vertex location, e.g. `us-central1` or `global`. */
export const GCP_LOCATION_PATTERN = TEMPLATE_VARIABLES["google-vertex"]!.GOOGLE_VERTEX_LOCATION!;

const API_KEY_FIELD: CredentialField = {
    name: "apiKey",
    label: "API key",
    secret: true,
    pattern: API_KEY_PATTERN,
};

const apiKeyOnly = [API_KEY_FIELD] as const;

function bearerCheck(url: string, verified: boolean): KeyCheck {
    return { method: "GET", url, auth: "bearer", verified };
}

export const PROVIDERS = [
    // ---- Tier 1 ----
    {
        id: "openai",
        label: "OpenAI",
        tier: 1,
        kind: "native",
        sdkPackage: "@ai-sdk/openai",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "sk-",
        keyPageUrl: "https://platform.openai.com/api-keys",
        keyCheck: bearerCheck("https://api.openai.com/v1/models", true),
        envVars: ["OPENAI_API_KEY"],
    },
    {
        id: "anthropic",
        label: "Anthropic",
        tier: 1,
        kind: "native",
        sdkPackage: "@ai-sdk/anthropic",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "sk-ant-",
        keyPageUrl: "https://platform.claude.com/settings/keys",
        keyCheck: {
            method: "GET",
            url: "https://api.anthropic.com/v1/models",
            auth: "x-api-key",
            headers: { "anthropic-version": "2023-06-01" },
            verified: true,
        },
        envVars: ["ANTHROPIC_API_KEY"],
    },
    {
        id: "google",
        label: "Google Gemini",
        tier: 1,
        kind: "native",
        sdkPackage: "@ai-sdk/google",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "AIza",
        keyPageUrl: "https://aistudio.google.com/apikey",
        keyCheck: {
            method: "GET",
            url: "https://generativelanguage.googleapis.com/v1beta/models",
            auth: "x-goog-api-key",
            verified: true,
        },
        envVars: ["GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"],
    },
    {
        id: "nvidia",
        label: "NVIDIA",
        tier: 1,
        kind: "openai-compatible",
        sdkPackage: "@ai-sdk/openai-compatible",
        baseURL: "https://integrate.api.nvidia.com/v1",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "nvapi-",
        keyPageUrl: "https://build.nvidia.com/settings",
        // Not GET /v1/models: it answers 200 to any key, even none (checked
        // 2026-12-13). A chat request with no messages is authenticated first
        // (bad key → 403 "Authorization failed", no key → 401) and then fails
        // validation (400/422) without generating a token.
        modelsUrl: "https://integrate.api.nvidia.com/v1/models",
        keyCheck: {
            method: "POST",
            url: "https://integrate.api.nvidia.com/v1/chat/completions",
            body: JSON.stringify({ model: "moonshotai/kimi-k3.1-pro", messages: [], max_tokens: 1 }),
            acceptedStatuses: [400, 422],
            auth: "bearer",
            verified: true,
        },
        envVars: ["NVIDIA_API_KEY", "NGC_API_KEY"],
    },
    {
        id: "xai",
        label: "xAI",
        tier: 1,
        kind: "native",
        sdkPackage: "@ai-sdk/xai",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "xai-",
        keyPageUrl: "https://console.x.ai/team/default/api-keys",
        keyCheck: bearerCheck("https://api.x.ai/v1/models", false),
        envVars: ["XAI_API_KEY"],
    },
    {
        id: "mistral",
        label: "Mistral",
        tier: 1,
        kind: "native",
        sdkPackage: "@ai-sdk/mistral",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://console.mistral.ai/api-keys",
        keyCheck: bearerCheck("https://api.mistral.ai/v1/models", false),
        envVars: ["MISTRAL_API_KEY"],
    },
    {
        id: "openrouter",
        label: "OpenRouter",
        tier: 1,
        kind: "openai-compatible",
        sdkPackage: "@ai-sdk/openai-compatible",
        baseURL: "https://openrouter.ai/api/v1",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "sk-or-",
        keyPageUrl: "https://openrouter.ai/settings/keys",
        // Not GET /models: that list is public. GET /key returns the key's own
        // info and 401 for a bad or missing key (checked 2026-12-13).
        keyCheck: bearerCheck("https://openrouter.ai/api/v1/key", true),
        modelsUrl: "https://openrouter.ai/api/v1/models",
        envVars: ["OPENROUTER_API_KEY"],
    },
    {
        id: "groq",
        label: "Groq",
        tier: 1,
        kind: "native",
        sdkPackage: "@ai-sdk/groq",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "gsk_",
        keyPageUrl: "https://console.groq.com/keys",
        // Documented at https://console.groq.com/docs/models ("Get All Available Models").
        keyCheck: bearerCheck("https://api.groq.com/openai/v1/models", true),
        envVars: ["GROQ_API_KEY"],
    },
    {
        id: "deepseek",
        label: "DeepSeek",
        tier: 1,
        kind: "native",
        sdkPackage: "@ai-sdk/deepseek",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "sk-",
        keyPageUrl: "https://platform.deepseek.com/api_keys",
        keyCheck: bearerCheck("https://api.deepseek.com/models", false),
        envVars: ["DEEPSEEK_API_KEY"],
    },

    // ---- Tier 2 (Phase 7: confirm every unverified key check) ----
    {
        id: "togetherai",
        label: "Together AI",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/togetherai",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://api.together.ai/settings/api-keys",
        keyCheck: bearerCheck("https://api.together.xyz/v1/models", false),
        envVars: ["TOGETHER_AI_API_KEY", "TOGETHER_API_KEY"],
    },
    {
        id: "fireworks-ai",
        label: "Fireworks",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/fireworks",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "fw_",
        keyPageUrl: "https://app.fireworks.ai/settings/users/api-keys",
        keyCheck: bearerCheck("https://api.fireworks.ai/inference/v1/models", false),
        envVars: ["FIREWORKS_API_KEY"],
    },
    {
        id: "cerebras",
        label: "Cerebras",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/cerebras",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "csk-",
        keyPageUrl: "https://cloud.cerebras.ai/platform",
        keyCheck: bearerCheck("https://api.cerebras.ai/v1/models", false),
        envVars: ["CEREBRAS_API_KEY"],
    },
    {
        id: "deepinfra",
        label: "DeepInfra",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/deepinfra",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://deepinfra.com/dash/api_keys",
        keyCheck: bearerCheck("https://api.deepinfra.com/v1/openai/models", false),
        envVars: ["DEEPINFRA_API_KEY"],
    },
    {
        id: "moonshotai",
        label: "Moonshot AI",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/moonshotai",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "sk-",
        keyPageUrl: "https://platform.moonshot.ai/console/api-keys",
        keyCheck: bearerCheck("https://api.moonshot.ai/v1/models", false),
        envVars: ["MOONSHOT_API_KEY"],
    },
    {
        id: "alibaba",
        label: "Alibaba Cloud (Qwen)",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/alibaba",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "sk-",
        keyPageUrl: "https://modelstudio.console.alibabacloud.com/",
        keyCheck: bearerCheck("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models", false),
        envVars: ["ALIBABA_API_KEY", "DASHSCOPE_API_KEY"],
    },
    {
        id: "cohere",
        label: "Cohere",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/cohere",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://dashboard.cohere.com/api-keys",
        keyCheck: bearerCheck("https://api.cohere.com/v1/models", false),
        envVars: ["COHERE_API_KEY", "CO_API_KEY"],
    },
    {
        id: "perplexity",
        label: "Perplexity",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/perplexity",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "pplx-",
        keyPageUrl: "https://www.perplexity.ai/account/api/keys",
        // No cheap zero-token endpoint; validated on first request.
        envVars: ["PERPLEXITY_API_KEY"],
    },
    {
        id: "huggingface",
        label: "Hugging Face",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/huggingface",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "hf_",
        keyPageUrl: "https://huggingface.co/settings/tokens",
        keyCheck: bearerCheck("https://huggingface.co/api/whoami-v2", false),
        envVars: ["HUGGINGFACE_API_KEY", "HF_TOKEN"],
    },
    {
        id: "baseten",
        label: "Baseten",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/baseten",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://app.baseten.co/settings/api_keys",
        envVars: ["BASETEN_API_KEY"],
    },
    {
        id: "minimax",
        label: "MiniMax",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/minimax",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://platform.minimax.io/user-center/basic-information/interface-key",
        envVars: ["MINIMAX_API_KEY"],
    },
    {
        id: "zai",
        label: "Z.ai",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/zai",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://z.ai/manage-apikey/apikey-list",
        envVars: ["ZHIPU_API_KEY", "ZAI_API_KEY"],
    },
    {
        id: "meta",
        label: "Meta Llama API",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/meta",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://llama.developer.meta.com/",
        envVars: ["META_MODEL_API_KEY", "LLAMA_API_KEY"],
    },
    {
        id: "azure",
        label: "Azure OpenAI",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/azure",
        credentialFields: [
            API_KEY_FIELD,
            {
                name: "resourceName",
                label: "Resource name",
                templateVar: "AZURE_RESOURCE_NAME",
                secret: false,
                pattern: AZURE_RESOURCE_NAME_PATTERN,
            },
        ],
        keyPageUrl: "https://portal.azure.com/",
        // Azure OpenAI v1 API: list models with the `api-key` header.
        keyCheck: {
            method: "GET",
            url: "https://${AZURE_RESOURCE_NAME}.openai.azure.com/openai/v1/models",
            auth: "api-key",
            verified: false,
        },
        envVars: ["AZURE_API_KEY", "AZURE_OPENAI_API_KEY"],
    },
    {
        id: "amazon-bedrock",
        label: "Amazon Bedrock",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/amazon-bedrock",
        credentialFields: [
            API_KEY_FIELD,
            {
                name: "region",
                label: "AWS region",
                templateVar: "AWS_REGION",
                secret: false,
                pattern: AWS_REGION_PATTERN,
            },
        ],
        keyPageUrl: "https://console.aws.amazon.com/bedrock/home#/api-keys",
        // Region-specific; validated on first request.
        envVars: ["AWS_BEARER_TOKEN_BEDROCK"],
    },
    {
        id: "google-vertex",
        label: "Google Vertex AI (express mode)",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/google-vertex",
        // Express mode: the key alone. The SDK calls the global endpoint
        // (aiplatform.googleapis.com/v1/publishers/google), so no project or
        // location is needed; only Gemini models accept express keys.
        credentialFields: apiKeyOnly,
        keyPrefixHint: "AQ.",
        keyPageUrl: "https://console.cloud.google.com/vertex-ai/studio/settings/api-keys",
        envVars: ["GOOGLE_VERTEX_API_KEY"],
    },
    {
        id: "vercel",
        label: "Vercel AI Gateway",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/gateway",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://vercel.com/dashboard/ai-gateway/api-keys",
        keyCheck: bearerCheck("https://ai-gateway.vercel.sh/v1/models", false),
        envVars: ["AI_GATEWAY_API_KEY"],
    },
] as const satisfies readonly ProviderDefinition[];

/** True for a provider with curated overlay data. */
export function isProviderId(value: string): value is CuratedProviderId {
    return (PROVIDER_IDS as readonly string[]).includes(value);
}

/** Curated overlay entry only. Use `deriveProvider` for catalog providers. */
export function findProvider(id: string): ProviderDefinition | undefined {
    const provider = PROVIDERS.find((entry) => entry.id === id);
    return provider ? { ...provider, curated: true } : undefined;
}

export function getProvider(id: CuratedProviderId): ProviderDefinition {
    const provider = findProvider(id);
    if (!provider) throw new Error(`Unknown provider: ${id}`);
    return provider;
}

/** Env var the CLI reads as a read-only fallback when no keychain is available. */
export function getCleoCodeKeyEnvVar(id: ProviderId): string {
    return `CLEOCODE_${id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_API_KEY`;
}

/** models.dev env names that hold secrets (not regions, resource names, hosts...). */
export function isSecretEnvName(name: string): boolean {
    return /(KEY|TOKEN|SECRET|PAT)$/.test(name) && name !== "GOOGLE_APPLICATION_CREDENTIALS";
}

const TEMPLATE_FIELD: Readonly<Record<string, Omit<CredentialField, "pattern" | "templateVar">>> = {
    AZURE_RESOURCE_NAME: { name: "resourceName", label: "Resource name", secret: false },
    AWS_REGION: { name: "region", label: "AWS region", secret: false },
    GOOGLE_VERTEX_PROJECT: { name: "project", label: "Google Cloud project", secret: false },
    GOOGLE_VERTEX_LOCATION: { name: "location", label: "Location", secret: false },
    // GOOGLE_VERTEX_ENDPOINT is derived from the location, never asked for.
};

function mostCommon<T>(values: readonly T[]): T | undefined {
    const counts = new Map<T, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    let best: T | undefined;
    let bestCount = 0;
    for (const [value, count] of counts) {
        if (count > bestCount) {
            best = value;
            bestCount = count;
        }
    }
    return best;
}

/**
 * Full definition for a catalog provider: the curated overlay where it exists,
 * otherwise defaults derived from models.dev (name, doc page, env names, the
 * most common package and base URL, template fields).
 */
export function deriveProvider(catalogProvider: CatalogProvider): ProviderDefinition {
    const override = findProvider(catalogProvider.id);
    const packages = catalogProvider.models.map((model) => model.api.package);
    const sdkPackage = mostCommon(packages) ?? "@ai-sdk/openai-compatible";
    const urls = catalogProvider.models.map((model) => model.api.baseURL);
    const baseURL = mostCommon(urls);
    const templated = baseURL?.includes("${") ?? false;
    const envVars = [
        ...new Set([...(override?.envVars ?? []), ...catalogProvider.env.filter(isSecretEnvName)]),
    ];

    if (override) {
        return { ...override, label: override.label, envVars };
    }

    const templateFields: CredentialField[] = Object.entries(TEMPLATE_VARIABLES[catalogProvider.id] ?? {})
        .filter(([variable]) => variable in TEMPLATE_FIELD)
        .map(([variable, pattern]) => ({ ...TEMPLATE_FIELD[variable]!, templateVar: variable, pattern }));

    const openaiCompatible = sdkPackage === "@ai-sdk/openai-compatible";
    const definition: ProviderDefinition = {
        id: catalogProvider.id,
        label: catalogProvider.name,
        tier: 2,
        kind: openaiCompatible ? "openai-compatible" : "native",
        sdkPackage,
        credentialFields: [API_KEY_FIELD, ...templateFields],
        keyPageUrl: catalogProvider.doc ?? "https://models.dev",
        envVars,
    };
    if (openaiCompatible && baseURL && !templated) {
        definition.baseURL = baseURL;
        // Unverified default (plan 7.3): most openai-compatible APIs list models here.
        definition.keyCheck = bearerCheck(`${baseURL}/models`, false);
    }
    return definition;
}

/** Definition for any provider id: catalog-derived when a catalog is given, else the overlay. */
export function resolveProvider(id: string, catalog?: CatalogIndex): ProviderDefinition | undefined {
    if (!isValidProviderId(id)) return undefined;
    const catalogProvider = catalog?.provider(id);
    if (catalogProvider) return deriveProvider(catalogProvider);
    return findProvider(id);
}

/** Every provider key env var (upstream names + CleoCode fallbacks), for env scrubbing. */
export function getAllProviderKeyEnvVars(catalog?: CatalogIndex): string[] {
    const names = new Set<string>();
    for (const provider of PROVIDERS) {
        for (const name of provider.envVars) names.add(name);
        names.add(getCleoCodeKeyEnvVar(provider.id));
    }
    for (const provider of catalog?.catalog.providers ?? []) {
        for (const name of provider.env.filter(isSecretEnvName)) names.add(name);
        names.add(getCleoCodeKeyEnvVar(provider.id));
    }
    return [...names];
}

/**
 * Bring-your-own-key provider catalog (plan: incoming features/bring-your-own-key.md).
 *
 * Pure data shared by the CLI (key store, `/keys`, key checks) and the server
 * (per-request provider factory). Nothing here performs I/O.
 *
 * `keyCheck.verified` is true when the endpoint was confirmed against the
 * provider's official docs; unverified checks are confirmed in Phase 7.
 */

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
    // Tier 2
    "togetherai",
    "fireworks",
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
    "bedrock",
    "vertex",
    "gateway",
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export type ProviderTier = 1 | 2;

/** How the server builds the provider: a dedicated `@ai-sdk/*` package or `@ai-sdk/openai-compatible`. */
export type ProviderKind = "native" | "openai-compatible";

export type CredentialFieldName = "apiKey" | "region" | "resourceName";

export type CredentialField = {
    name: CredentialFieldName;
    label: string;
    /** Secret values are masked in the UI and stored in the OS keychain. */
    secret: boolean;
    pattern: RegExp;
};

export type KeyCheckAuth = "bearer" | "x-api-key" | "x-goog-api-key";

export type KeyCheck = {
    method: "GET";
    url: string;
    auth: KeyCheckAuth;
    headers?: Readonly<Record<string, string>>;
    verified: boolean;
};

export type ProviderDefinition = {
    id: ProviderId;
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
     * Environment variables that hold this provider's key in common tooling.
     * The CLI strips them from the `bash` tool's child environment.
     */
    envVars: readonly string[];
};

/** Printable ASCII without spaces; generous length bounds for every provider. */
export const API_KEY_PATTERN = /^[\x21-\x7E]{8,512}$/;
/** AWS region, e.g. `us-east-1`, `eu-central-2`, `us-gov-west-1`. */
export const AWS_REGION_PATTERN = /^[a-z]{2}(-gov)?-[a-z]+-\d{1,2}$/;
/** Azure resource name: 2-64 lowercase letters, digits or hyphens; becomes a subdomain. */
export const AZURE_RESOURCE_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/;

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
        keyCheck: bearerCheck("https://integrate.api.nvidia.com/v1/models", true),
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
        id: "fireworks",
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
        envVars: ["ZAI_API_KEY"],
    },
    {
        id: "meta",
        label: "Meta Llama API",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/meta",
        credentialFields: apiKeyOnly,
        keyPageUrl: "https://llama.developer.meta.com/",
        envVars: ["LLAMA_API_KEY", "META_API_KEY"],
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
                secret: false,
                pattern: AZURE_RESOURCE_NAME_PATTERN,
            },
        ],
        keyPageUrl: "https://portal.azure.com/",
        // Needs the resource name; validated on first request.
        envVars: ["AZURE_API_KEY", "AZURE_OPENAI_API_KEY"],
    },
    {
        id: "bedrock",
        label: "Amazon Bedrock",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/amazon-bedrock",
        credentialFields: [
            API_KEY_FIELD,
            {
                name: "region",
                label: "AWS region",
                secret: false,
                pattern: AWS_REGION_PATTERN,
            },
        ],
        keyPageUrl: "https://console.aws.amazon.com/bedrock/home#/api-keys",
        // Region-specific; validated on first request.
        envVars: ["AWS_BEARER_TOKEN_BEDROCK"],
    },
    {
        id: "vertex",
        label: "Google Vertex AI (express mode)",
        tier: 2,
        kind: "native",
        sdkPackage: "@ai-sdk/google-vertex",
        credentialFields: apiKeyOnly,
        keyPrefixHint: "AQ.",
        keyPageUrl: "https://console.cloud.google.com/vertex-ai/studio/settings/api-keys",
        envVars: ["GOOGLE_VERTEX_API_KEY"],
    },
    {
        id: "gateway",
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

export function isProviderId(value: string): value is ProviderId {
    return (PROVIDER_IDS as readonly string[]).includes(value);
}

export function findProvider(id: string): ProviderDefinition | undefined {
    return PROVIDERS.find((provider) => provider.id === id);
}

export function getProvider(id: ProviderId): ProviderDefinition {
    const provider = findProvider(id);
    if (!provider) throw new Error(`Unknown provider: ${id}`);
    return provider;
}

/** Env var the CLI reads as a read-only fallback when no keychain is available. */
export function getCleoCodeKeyEnvVar(id: ProviderId): string {
    return `CLEOCODE_${id.toUpperCase()}_API_KEY`;
}

/** Every provider key env var (upstream names + CleoCode fallbacks), for env scrubbing. */
export function getAllProviderKeyEnvVars(): string[] {
    const names = new Set<string>();
    for (const provider of PROVIDERS) {
        for (const name of provider.envVars) names.add(name);
        names.add(getCleoCodeKeyEnvVar(provider.id));
    }
    return [...names];
}

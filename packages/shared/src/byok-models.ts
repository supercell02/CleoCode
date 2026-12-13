/**
 * Curated bring-your-own-key model catalog + qualified-id helpers (BYOK Phase 1.2).
 *
 * BYOK model ids are qualified as `provider:modelId` (split on the FIRST colon,
 * so model ids may contain colons, e.g. Bedrock `...-v1:0`). Platform models
 * (CleoCode credits) keep bare ids without a colon, so the two never collide.
 *
 * Decision D4: a curated list per provider plus free-text custom model ids.
 * Custom ids have unknown pricing (`cost n/a`) and are treated as tool-less
 * until proven otherwise.
 *
 * Prices: USD per 1M tokens, verified 2026-12-13 from the official pages listed
 * in docs/cost-estimation.md. NVIDIA's hosted API runs on trial credits and has
 * no per-token price, so its entries have no `pricing`.
 */

import { SUPPORTED_CHAT_MODELS, type ModelPricing } from "./models";
import { isProviderId, type ProviderId } from "./providers";

export type ByokModelDefinition = {
    provider: ProviderId;
    /** The provider's own model id, sent in the request body. */
    modelId: string;
    label: string;
    pricing?: ModelPricing;
    /** Safe to use in BUILD mode (agent tools). */
    supportsTools: boolean;
    /** Allowed `reasoning_effort` values, when the model exposes them. */
    reasoningEfforts?: readonly string[];
    /** Extra request-body fields the model needs (NVIDIA `chat_template_kwargs`, ...). */
    bodyExtras?: Readonly<Record<string, unknown>>;
    /**
     * Whether streaming usage (`stream_options.include_usage`) is accepted.
     * Defaults to true. Strict NVIDIA schemas may reject it (plan research section 3.2).
     */
    streamUsage?: boolean;
    /** The model wants earlier `reasoning_content` sent back in history. */
    preserveReasoning?: boolean;
    contextWindow?: number;
    /** Date (YYYY-MM-DD) the id, capabilities and price were last checked. */
    verifiedAt: string;
    /** Why it is limited, shown in the model picker (e.g. "needs probe"). */
    note?: string;
};

export type ByokModel = ByokModelDefinition & {
    /** Qualified id: `provider:modelId`. */
    id: string;
    custom: false;
};

export type CustomByokModel = {
    id: string;
    provider: ProviderId;
    modelId: string;
    label: string;
    pricing?: undefined;
    supportsTools: false;
    custom: true;
};

export type ResolvedByokModel = ByokModel | CustomByokModel;

const VERIFIED = "2026-12-13";

/** Same models as the platform list, priced at the same official list prices. */
const PLATFORM_MIRRORS: ByokModelDefinition[] = SUPPORTED_CHAT_MODELS.map((model) => ({
    provider: model.provider,
    modelId: model.id,
    label: model.id,
    pricing: model.pricing,
    supportsTools: true,
    verifiedAt: VERIFIED,
}));

const NVIDIA_NEEDS_PROBE =
    "Tool calling not in NVIDIA's API schema; enabled after the probe passes";

const CURATED: ByokModelDefinition[] = [
    ...PLATFORM_MIRRORS,

    // ---- Google Gemini (aistudio.google.com/docs/pricing, paid tier, standard) ----
    {
        provider: "google",
        modelId: "gemini-4-carbon",
        label: "Gemini 4 Carbon",
        pricing: { inputUsdPerMillionTokens: 4, outputUsdPerMillionTokens: 20 },
        supportsTools: true,
        contextWindow: 1_000_000,
        verifiedAt: VERIFIED,
    },
    {
        provider: "google",
        modelId: "gemini-4-neon",
        label: "Gemini 4 Neon",
        pricing: { inputUsdPerMillionTokens: 3, outputUsdPerMillionTokens: 15 },
        supportsTools: true,
        contextWindow: 1_000_000,
        verifiedAt: VERIFIED,
    },
    {
        provider: "google",
        modelId: "gemini-4-hydrogen",
        label: "Gemini 4 Hydrogen",
        pricing: { inputUsdPerMillionTokens: 1.5, outputUsdPerMillionTokens: 7.5 },
        supportsTools: true,
        contextWindow: 1_000_000,
        verifiedAt: VERIFIED,
    },
    {
        provider: "google",
        modelId: "gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        // Price rises to $1.50 / $7.50 on 2027-01-01: update then.
        pricing: { inputUsdPerMillionTokens: 0.75, outputUsdPerMillionTokens: 3.75 },
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "google",
        modelId: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash-Lite",
        pricing: { inputUsdPerMillionTokens: 0.3, outputUsdPerMillionTokens: 2.5 },
        supportsTools: true,
        verifiedAt: VERIFIED,
    },

    // ---- NVIDIA (build.nvidia.com; trial credits, no per-token price) ----
    // Tier A: tool calling present in the API schema.
    {
        provider: "nvidia",
        modelId: "moonshotai/kimi-k3.1-pro",
        label: "Kimi K3.1 Pro",
        supportsTools: true,
        reasoningEfforts: ["low", "high", "max"],
        contextWindow: 1_048_576,
        verifiedAt: VERIFIED,
    },
    {
        provider: "nvidia",
        modelId: "mistralai/mistral-large-4-1t-a52b",
        label: "Mistral Large 4",
        supportsTools: true,
        // Always reasons; `none` is rejected with 400.
        reasoningEfforts: ["low", "medium", "high"],
        preserveReasoning: true,
        contextWindow: 262_144,
        verifiedAt: VERIFIED,
    },
    {
        provider: "nvidia",
        modelId: "stepfun-ai/step-5-preview",
        label: "Step 5 Preview",
        supportsTools: true,
        // Always reasons; enable_thinking must stay true.
        bodyExtras: { chat_template_kwargs: { enable_thinking: true, preserve_thinking: true } },
        preserveReasoning: true,
        contextWindow: 1_048_576,
        verifiedAt: VERIFIED,
        note: "Preview model",
    },
    {
        provider: "nvidia",
        modelId: "thinkingmachines/inkling-2-small",
        label: "Inkling 2 Small",
        supportsTools: true,
        reasoningEfforts: ["none", "minimal", "low", "medium", "high", "xhigh", "max"],
        verifiedAt: VERIFIED,
    },
    {
        provider: "nvidia",
        modelId: "thinkingmachines/inkling-2-mini",
        label: "Inkling 2 Mini",
        supportsTools: true,
        reasoningEfforts: ["none", "minimal", "low", "medium", "high", "xhigh", "max"],
        verifiedAt: VERIFIED,
    },
    {
        provider: "nvidia",
        modelId: "nvidia/nemotron-3.5-super-vl-120b-a12b",
        label: "Nemotron 3.5 Super VL",
        supportsTools: true,
        reasoningEfforts: ["none", "low", "high"],
        verifiedAt: VERIFIED,
    },
    {
        provider: "nvidia",
        modelId: "minimaxai/minimax-m3.1-flash",
        label: "MiniMax M3.1 Flash",
        supportsTools: true,
        contextWindow: 1_000_000,
        verifiedAt: VERIFIED,
    },
    {
        provider: "nvidia",
        modelId: "nvidia/nemotron-3.5-bolt-e4b",
        label: "Nemotron 3.5 Bolt E4B",
        supportsTools: true,
        bodyExtras: { chat_template_kwargs: { enable_thinking: true } },
        verifiedAt: VERIFIED,
    },
    // Tier B: overview says tool calling, API schema does not (strict schema).
    {
        provider: "nvidia",
        modelId: "nvidia/nemotron-3-ultra-550b-a55b",
        label: "Nemotron 3 Ultra",
        supportsTools: false,
        reasoningEfforts: ["none", "medium", "high"],
        bodyExtras: {
            chat_template_kwargs: { enable_thinking: true, force_nonempty_content: true },
        },
        streamUsage: false,
        contextWindow: 1_048_576,
        verifiedAt: VERIFIED,
        note: NVIDIA_NEEDS_PROBE,
    },
    {
        provider: "nvidia",
        modelId: "z-ai/glm-5.3-flash",
        label: "GLM 5.3 Flash",
        supportsTools: false,
        streamUsage: false,
        verifiedAt: VERIFIED,
        note: NVIDIA_NEEDS_PROBE,
    },
    {
        provider: "nvidia",
        modelId: "poolside/laguna-xs-2.1",
        label: "Laguna XS 2.1",
        supportsTools: false,
        bodyExtras: { chat_template_kwargs: { enable_thinking: true } },
        streamUsage: false,
        contextWindow: 262_144,
        verifiedAt: VERIFIED,
        note: NVIDIA_NEEDS_PROBE,
    },
    // Tier C: chat only.
    {
        provider: "nvidia",
        modelId: "nvidia/nemotron-3.5-lightning-30b-a3b",
        label: "Nemotron 3.5 Lightning",
        supportsTools: false,
        bodyExtras: { chat_template_kwargs: { enable_thinking: true } },
        streamUsage: false,
        verifiedAt: VERIFIED,
        note: "Chat only (no tool calling)",
    },
    {
        provider: "nvidia",
        modelId: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
        label: "Nemotron 3 Nano Omni",
        supportsTools: false,
        streamUsage: false,
        verifiedAt: VERIFIED,
        note: "Chat only (no tool calling)",
    },

    // ---- xAI (docs.grok.com/developers/models) ----
    {
        provider: "xai",
        modelId: "grok-4.7",
        label: "Grok 4.7",
        pricing: { inputUsdPerMillionTokens: 2, outputUsdPerMillionTokens: 6 },
        supportsTools: true,
        contextWindow: 500_000,
        verifiedAt: VERIFIED,
    },

    // ---- Mistral (docs.mistral.ai/inference/pricing; `-latest` aliases) ----
    {
        provider: "mistral",
        modelId: "mistral-large-latest",
        label: "Mistral Large 4",
        pricing: { inputUsdPerMillionTokens: 0.7, outputUsdPerMillionTokens: 2.1 },
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "mistral",
        modelId: "mistral-small-latest",
        label: "Mistral Small 4",
        pricing: { inputUsdPerMillionTokens: 0.15, outputUsdPerMillionTokens: 0.6 },
        supportsTools: true,
        contextWindow: 256_000,
        verifiedAt: VERIFIED,
    },

    // ---- Groq (console.groq.com/docs/models, production models) ----
    {
        provider: "groq",
        modelId: "openai/gpt-oss-120b",
        label: "GPT OSS 120B",
        pricing: { inputUsdPerMillionTokens: 0.33, outputUsdPerMillionTokens: 0.71 },
        supportsTools: true,
        contextWindow: 131_072,
        verifiedAt: VERIFIED,
    },
    {
        provider: "groq",
        modelId: "openai/gpt-oss-20b",
        label: "GPT OSS 20B",
        pricing: { inputUsdPerMillionTokens: 0.17, outputUsdPerMillionTokens: 0.36 },
        supportsTools: true,
        contextWindow: 131_072,
        verifiedAt: VERIFIED,
    },

    // ---- DeepSeek (api-docs.deepseek.com/quick_start/pricing) ----
    // Peak (cache-miss) prices; off-peak is half, so estimates are an upper bound.
    {
        provider: "deepseek",
        modelId: "deepseek-flash",
        label: "DeepSeek V4.1 Flash",
        pricing: { inputUsdPerMillionTokens: 0.3, outputUsdPerMillionTokens: 1.2 },
        supportsTools: true,
        contextWindow: 1_000_000,
        verifiedAt: VERIFIED,
    },
    {
        provider: "deepseek",
        modelId: "deepseek-v4-pro",
        label: "DeepSeek V4 Pro",
        pricing: { inputUsdPerMillionTokens: 1.32, outputUsdPerMillionTokens: 3.96 },
        supportsTools: true,
        contextWindow: 1_000_000,
        verifiedAt: VERIFIED,
    },
];

export function toQualifiedModelId(provider: ProviderId, modelId: string): string {
    return `${provider}:${modelId}`;
}

export const BYOK_MODELS: readonly ByokModel[] = CURATED.map((model) => ({
    ...model,
    id: toQualifiedModelId(model.provider, model.modelId),
    custom: false as const,
}));

/**
 * Provider model id rules for custom ids: starts alphanumeric, then letters,
 * digits and `. _ - / : @`, at most 200 chars. Blocks whitespace, `?`, `#`,
 * `..` traversal and control characters.
 */
export const CUSTOM_MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-/:@]{0,199}$/;

export function isValidProviderModelId(modelId: string): boolean {
    return CUSTOM_MODEL_ID_PATTERN.test(modelId) && !modelId.includes("..");
}

/** Split `provider:modelId` on the first colon. Null when it is not a valid BYOK id. */
export function parseQualifiedModelId(
    id: string,
): { provider: ProviderId; modelId: string } | null {
    const separator = id.indexOf(":");
    if (separator <= 0) return null;

    const provider = id.slice(0, separator);
    const modelId = id.slice(separator + 1);
    if (!isProviderId(provider) || !isValidProviderModelId(modelId)) return null;

    return { provider, modelId };
}

export function isByokModelId(id: string): boolean {
    return parseQualifiedModelId(id) !== null;
}

/** Curated entry only. */
export function findByokModel(id: string): ByokModel | undefined {
    return BYOK_MODELS.find((model) => model.id === id);
}

/** Curated entry, or a custom (unpriced, tool-less) entry for any valid qualified id. */
export function resolveByokModel(id: string): ResolvedByokModel | undefined {
    const curated = findByokModel(id);
    if (curated) return curated;

    const parsed = parseQualifiedModelId(id);
    if (!parsed) return undefined;

    return {
        id: toQualifiedModelId(parsed.provider, parsed.modelId),
        provider: parsed.provider,
        modelId: parsed.modelId,
        label: parsed.modelId,
        supportsTools: false,
        custom: true,
    };
}

export function getByokModelsForProvider(provider: ProviderId): ByokModel[] {
    return BYOK_MODELS.filter((model) => model.provider === provider);
}

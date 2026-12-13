/**
 * Bring-your-own-key models: qualified-id helpers, the CleoCode model overlay,
 * and resolution against the models.dev catalog (BYOK Phase 1 + 1b.4).
 *
 * Resolution order for `provider:modelId`:
 *   1. models.dev catalog entry, with the curated overlay below applied on top
 *      (overlay fields win: verified prices, NVIDIA body extras, tool flags);
 *   2. curated entry alone (no catalog loaded yet, or the model left models.dev);
 *   3. custom id (decision D4): unpriced, tool-less.
 * Curated entries are also the "featured" models shown first in the picker.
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

import {
    isValidModelId,
    isValidProviderId,
    type CatalogApi,
    type CatalogIndex,
    type CatalogModel,
} from "./catalog";
import { SUPPORTED_CHAT_MODELS, type ModelPricing } from "./models";
import { isProviderId, type CuratedProviderId, type ProviderId } from "./providers";

export type ByokModelDefinition = {
    provider: CuratedProviderId;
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

/** A curated overlay entry with its qualified id. */
export type ByokModel = ByokModelDefinition & {
    /** Qualified id: `provider:modelId`. */
    id: string;
    custom: false;
};

/** What the server and the picker use: one shape for every source. */
export type ResolvedByokModel = {
    id: string;
    provider: ProviderId;
    modelId: string;
    label: string;
    source: "catalog" | "curated" | "custom";
    /** In the curated overlay: shown first in the picker. */
    featured: boolean;
    custom: boolean;
    supportsTools: boolean;
    /** Undefined: price unknown or zero (shown as "cost n/a"). */
    pricing?: ModelPricing;
    reasoningEfforts?: readonly string[];
    bodyExtras?: Readonly<Record<string, unknown>>;
    streamUsage?: boolean;
    preserveReasoning?: boolean;
    contextWindow?: number;
    maxOutputTokens?: number;
    /** From the catalog: how the server calls this model. */
    api?: CatalogApi;
    reasoningField?: string;
    maxTokensField?: string;
    vision?: boolean;
    status?: "alpha" | "beta";
    note?: string;
};

const VERIFIED = "2026-12-13";

/** Same models as the platform list, priced at the same official list prices. */
// Free models are not mirrored: with your own key they're plain NVIDIA models
// (curated below, NVIDIA trial pricing), not priced at CleoCode's $0.
const PLATFORM_MIRRORS: ByokModelDefinition[] = SUPPORTED_CHAT_MODELS.filter(
    (model) => !("free" in model),
).map((model) => ({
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

    // ---- OpenRouter (openrouter.ai/models). Featured picks only: prices,
    // context and the other ~330 models come from the catalog. ----
    {
        provider: "openrouter",
        modelId: "anthropic/claude-sonnet-5.5",
        label: "Claude Sonnet 5.5",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "anthropic/claude-opus-5.5",
        label: "Claude Opus 5.5",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "openai/gpt-5.4",
        label: "GPT-5.4",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "openai/gpt-6-luna",
        label: "GPT-6 Luna",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "google/gemini-4-carbon",
        label: "Gemini 4 Carbon",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "x-ai/grok-4.7",
        label: "Grok 4.7",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "deepseek/deepseek-v4.1-flash",
        label: "DeepSeek V4.1 Flash",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "moonshotai/kimi-k3",
        label: "Kimi K3",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "z-ai/glm-5",
        label: "GLM-5",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "qwen/qwen3-coder",
        label: "Qwen3 Coder 480B A35B",
        supportsTools: true,
        verifiedAt: VERIFIED,
    },
    {
        provider: "openrouter",
        modelId: "openai/gpt-oss-120b",
        label: "GPT OSS 120B",
        supportsTools: true,
        verifiedAt: VERIFIED,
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

/**
 * One entry per id. A hand-written entry beats its platform mirror (e.g.
 * grok-4.7 and gemini-4-carbon are both CleoCode models and curated BYOK
 * models with context and reasoning details); the first position is kept.
 */
function dedupeCurated(models: readonly ByokModelDefinition[]): ByokModelDefinition[] {
    const mirrors = new Set(PLATFORM_MIRRORS);
    const byId = new Map<string, ByokModelDefinition>();
    for (const model of models) {
        const id = toQualifiedModelId(model.provider, model.modelId);
        const existing = byId.get(id);
        if (!existing || (mirrors.has(existing) && !mirrors.has(model))) byId.set(id, model);
    }
    return [...byId.values()];
}

export const BYOK_MODELS: readonly ByokModel[] = dedupeCurated(CURATED).map((model) => ({
    ...model,
    id: toQualifiedModelId(model.provider, model.modelId),
    custom: false as const,
}));

/** Ids of the curated models, in display order. */
export const FEATURED_MODEL_IDS: readonly string[] = BYOK_MODELS.map((model) => model.id);

/** @deprecated use MODEL_ID_PATTERN from catalog.ts; kept for existing imports. */
export { MODEL_ID_PATTERN as CUSTOM_MODEL_ID_PATTERN } from "./catalog";

export function isValidProviderModelId(modelId: string): boolean {
    return isValidModelId(modelId);
}

/** Split `provider:modelId` on the first colon. Null when it is not a valid BYOK id. */
export function parseQualifiedModelId(
    id: string,
): { provider: ProviderId; modelId: string } | null {
    const separator = id.indexOf(":");
    if (separator <= 0) return null;

    const provider = id.slice(0, separator);
    const modelId = id.slice(separator + 1);
    if (!isValidProviderId(provider) || !isValidModelId(modelId)) return null;

    return { provider, modelId };
}

/** Syntactic check only; platform ids never contain a colon. */
export function isByokModelId(id: string): boolean {
    return parseQualifiedModelId(id) !== null;
}

/** Curated overlay entry only. */
export function findByokModel(id: string): ByokModel | undefined {
    return BYOK_MODELS.find((model) => model.id === id);
}

function positivePricing(model: CatalogModel): ModelPricing | undefined {
    const cost = model.cost;
    if (!cost || (cost.input <= 0 && cost.output <= 0)) return undefined;
    return { inputUsdPerMillionTokens: cost.input, outputUsdPerMillionTokens: cost.output };
}

// ---- maker prefix on gateways -------------------------------------------------

/**
 * Providers that host many labs' models under `maker/model` ids (gateways
 * and NVIDIA's API catalog). Their catalog names lack the maker ("Claude
 * Sonnet 5.5"), so the label gets it: "Anthropic: Claude Sonnet 5.5"
 * (OpenRouter's own style).
 */
export const MAKER_PREFIXED_PROVIDERS: ReadonlySet<string> = new Set(["openrouter", "vercel", "nvidia"]);

/** Display names for maker slugs; anything else is title-cased. */
const MAKER_NAMES: Readonly<Record<string, string>> = {
    ai21: "AI21",
    "aion-labs": "Aion Labs",
    alibaba: "Alibaba",
    amazon: "Amazon",
    anthropic: "Anthropic",
    baidu: "Baidu",
    bytedance: "ByteDance",
    "bytedance-seed": "ByteDance Seed",
    cohere: "Cohere",
    deepseek: "DeepSeek",
    google: "Google",
    "ibm-granite": "IBM Granite",
    inclusionai: "inclusionAI",
    "inference-net": "Inference.net",
    liquid: "Liquid AI",
    meta: "Meta",
    "meta-llama": "Meta Llama",
    minimax: "MiniMax",
    minimaxai: "MiniMax",
    mistral: "Mistral",
    mistralai: "Mistral",
    moonshotai: "Moonshot AI",
    nousresearch: "Nous Research",
    nvidia: "NVIDIA",
    openai: "OpenAI",
    openrouter: "OpenRouter",
    perplexity: "Perplexity",
    poolside: "Poolside",
    qwen: "Qwen",
    rekaai: "Reka",
    spacexai: "SpaceX AI",
    stepfun: "StepFun",
    "stepfun-ai": "StepFun",
    tencent: "Tencent",
    thinkingmachines: "Thinking Machines",
    tngtech: "TNG",
    upstage: "Upstage",
    "x-ai": "xAI",
    xai: "xAI",
    xiaomi: "Xiaomi",
    "z-ai": "Z.ai",
    zai: "Z.ai",
};

/** `anthropic` → "Anthropic", `aion-labs` → "Aion Labs". */
export function makerName(slug: string): string {
    const known = MAKER_NAMES[slug.toLowerCase()];
    if (known) return known;
    return slug
        .split(/[-_]+/)
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");
}

/** Label with the maker in front, for gateway providers; unchanged otherwise. */
export function labelWithMaker(provider: string, modelId: string, label: string): string {
    if (!MAKER_PREFIXED_PROVIDERS.has(provider)) return label;
    const slash = modelId.indexOf("/");
    if (slash <= 0) return label;
    const maker = makerName(modelId.slice(0, slash).replace(/^~/, ""));
    if (!maker || label.toLowerCase().startsWith(`${maker.toLowerCase()}:`)) return label;
    return `${maker}: ${label}`;
}

function fromCatalog(
    provider: string,
    model: CatalogModel,
    overlay: ByokModel | undefined,
): ResolvedByokModel {
    const resolved: ResolvedByokModel = {
        id: toQualifiedModelId(provider, model.id),
        provider,
        modelId: model.id,
        label: model.name,
        source: "catalog",
        featured: overlay !== undefined,
        custom: false,
        supportsTools: model.tools,
        pricing: positivePricing(model),
        reasoningEfforts: model.reasoning?.efforts,
        contextWindow: model.limit?.context,
        maxOutputTokens: model.limit?.output,
        api: model.api,
        reasoningField: model.reasoningField,
        maxTokensField: model.maxTokensField,
        vision: model.vision,
        status: model.status,
    };
    resolved.label = labelWithMaker(provider, model.id, resolved.label);
    if (!overlay) return resolved;

    // Overlay wins wherever it says something.
    return {
        ...resolved,
        label: labelWithMaker(provider, model.id, overlay.label),
        supportsTools: overlay.supportsTools,
        pricing: overlay.pricing ?? resolved.pricing,
        reasoningEfforts: overlay.reasoningEfforts ?? resolved.reasoningEfforts,
        bodyExtras: overlay.bodyExtras,
        streamUsage: overlay.streamUsage,
        preserveReasoning: overlay.preserveReasoning,
        contextWindow: overlay.contextWindow ?? resolved.contextWindow,
        note: overlay.note,
    };
}

function fromOverlay(overlay: ByokModel): ResolvedByokModel {
    return {
        id: overlay.id,
        provider: overlay.provider,
        modelId: overlay.modelId,
        label: labelWithMaker(overlay.provider, overlay.modelId, overlay.label),
        source: "curated",
        featured: true,
        custom: false,
        supportsTools: overlay.supportsTools,
        pricing: overlay.pricing,
        reasoningEfforts: overlay.reasoningEfforts,
        bodyExtras: overlay.bodyExtras,
        streamUsage: overlay.streamUsage,
        preserveReasoning: overlay.preserveReasoning,
        contextWindow: overlay.contextWindow,
        note: overlay.note,
    };
}

/**
 * Resolve a qualified BYOK id: catalog (+ overlay), then overlay, then a
 * custom id. A custom id needs a provider the catalog knows, or a curated
 * provider when no catalog is loaded.
 */
export function resolveByokModel(id: string, catalog?: CatalogIndex): ResolvedByokModel | undefined {
    const parsed = parseQualifiedModelId(id);
    if (!parsed) return undefined;

    const qualified = toQualifiedModelId(parsed.provider, parsed.modelId);
    const overlay = findByokModel(qualified);
    const entry = catalog?.model(qualified);
    if (entry) return fromCatalog(entry.provider.id, entry.model, overlay);
    if (overlay) return fromOverlay(overlay);

    const providerKnown = catalog ? catalog.provider(parsed.provider) !== undefined : isProviderId(parsed.provider);
    if (!providerKnown) return undefined;

    return {
        id: qualified,
        provider: parsed.provider,
        modelId: parsed.modelId,
        label: parsed.modelId,
        source: "custom",
        featured: false,
        custom: true,
        supportsTools: false,
    };
}

/** Curated overlay models for one provider. */
export function getByokModelsForProvider(provider: ProviderId): ByokModel[] {
    return BYOK_MODELS.filter((model) => model.provider === provider);
}

/**
 * Every model for one provider: catalog models (overlay applied) plus curated
 * models missing from the catalog. Featured first, then by label.
 */
export function listProviderModels(provider: ProviderId, catalog?: CatalogIndex): ResolvedByokModel[] {
    const result = new Map<string, ResolvedByokModel>();
    for (const model of catalog?.provider(provider)?.models ?? []) {
        const qualified = toQualifiedModelId(provider, model.id);
        result.set(qualified, fromCatalog(provider, model, findByokModel(qualified)));
    }
    for (const overlay of getByokModelsForProvider(provider)) {
        if (!result.has(overlay.id)) result.set(overlay.id, fromOverlay(overlay));
    }
    return [...result.values()].sort(
        (a, b) => Number(b.featured) - Number(a.featured) || a.label.localeCompare(b.label),
    );
}

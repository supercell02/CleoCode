export type ModelPricing = {
    inputUsdPerMillionTokens: number;
    outputUsdPerMillionTokens: number;
};

export type SupportedProvider = "openai" | "anthropic" | "xai" | "google" | "nvidia";

type SupportedChatModelDefinition ={
    id: string;
    provider: SupportedProvider;
    pricing: ModelPricing;
    /**
     * Free for every signed-in user: no credits needed or charged. Served
     * with CleoCode's own key and rate-limited per user. Shown under "Free"
     * in /models.
     */
    free?: true;
};

export const SUPPORTED_CHAT_MODELS =  [
    // ---- Free models (add more here: provider "nvidia" + free: true) ----
    {
        // NVIDIA API catalog (build.nvidia.com), free-tier endpoint. Served
        // with the server's CLEOCODE_FREE_NVIDIA_API_KEY; tool calling and reasoning per
        // the NVIDIA overlay in byok-models.ts.
        id: "nvidia/nemotron-3.5-super-vl-120b-a12b",
        provider: "nvidia",
        free: true,
        pricing: {
            inputUsdPerMillionTokens: 0,
            outputUsdPerMillionTokens: 0
        },
    },
    {
        id: "claude-sonnet-4-6",
        provider: "anthropic",
        pricing: {
            inputUsdPerMillionTokens: 3,
            outputUsdPerMillionTokens: 15
        },
    },
    {
        id: "claude-haiku-4-5",
        provider: "anthropic",
        pricing: {
            inputUsdPerMillionTokens: 1,
            outputUsdPerMillionTokens: 5
        },
    },
    {
        id: "claude-opus-4-6",
        provider: "anthropic",
        pricing: {
            inputUsdPerMillionTokens: 5,
            outputUsdPerMillionTokens: 25
        },
    },
    {
        id: "gpt-5.4",
        provider: "openai",
        pricing: {
            inputUsdPerMillionTokens: 2.5,
            outputUsdPerMillionTokens: 15
        },
    },
    {
        id: "gpt-5.4-mini",
        provider: "openai",
        pricing: {
            inputUsdPerMillionTokens: 0.75,
            outputUsdPerMillionTokens: 4.5
        },
    },
    {
        // Replaced gpt-5.4-nano (deprecated, shuts down 2027-04-01).
        // Prices verified 2026-12-13, see docs/cost-estimation.md.
        id: "gpt-6-luna",
        provider: "openai",
        pricing: {
            inputUsdPerMillionTokens: 0.1,
            outputUsdPerMillionTokens: 0.5
        },
    },
    {
        // Prices verified 2026-12-13 on docs.x.ai/docs/models. xAI's
        // recommended model for code; 500k context.
        id: "grok-4.7",
        provider: "xai",
        pricing: {
            inputUsdPerMillionTokens: 2,
            outputUsdPerMillionTokens: 6
        },
    },
    {
        // Prices verified 2026-12-13 on ai.google.dev/gemini-api/docs/pricing
        // (paid tier, standard). Output includes thinking tokens.
        id: "gemini-4-carbon",
        provider: "google",
        pricing: {
            inputUsdPerMillionTokens: 4,
            outputUsdPerMillionTokens: 20
        },
    },
    {
        // Same source. Chosen over gemini-3.8-flash, whose price doubles on
        // 2027-01-01 ($0.75/$3.75 → $1.50/$7.50) and would be under-billed.
        id: "gemini-4-hydrogen",
        provider: "google",
        pricing: {
            inputUsdPerMillionTokens: 1.5,
            outputUsdPerMillionTokens: 7.5
        },
    },
] as const satisfies readonly SupportedChatModelDefinition[];

export type SupportedChatModel = (typeof SUPPORTED_CHAT_MODELS)[number];
export type SupportedChatModelId = SupportedChatModel["id"];

export function findSupportedChatModel(modelId: string){
    return SUPPORTED_CHAT_MODELS.find((model) => model.id === modelId);
}

/** True for CleoCode models that are free for everyone (no credits). */
export function isFreeChatModel(modelId: string): boolean {
    const model: SupportedChatModelDefinition | undefined = findSupportedChatModel(modelId);
    return model?.free === true;
}

/**
 * Models removed from SUPPORTED_CHAT_MODELS. They can no longer be selected or
 * billed, but saved sessions still reference them, so usage totals keep
 * pricing them at their last list price.
 */
export const RETIRED_CHAT_MODELS = [
    {
        id: "gpt-5.4-nano",
        provider: "openai",
        pricing: {
            inputUsdPerMillionTokens: 0.2,
            outputUsdPerMillionTokens: 1.25
        },
    },
] as const satisfies readonly SupportedChatModelDefinition[];

export const DEFAULT_CHAT_MODEL_ID: SupportedChatModelId = "gpt-5.4";

export type ModelPricing = {
    inputUsdPerMillionTokens: number;
    outputUsdPerMillionTokens: number;
};

export type SupportedProvider = "openai" | "anthropic";

type SupportedChatModelDefinition ={
    id: string;
    provider: SupportedProvider;
    pricing: ModelPricing;
};

export const SUPPORTED_CHAT_MODELS =  [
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
] as const satisfies readonly SupportedChatModelDefinition[];

export type SupportedChatModel = (typeof SUPPORTED_CHAT_MODELS)[number];
export type SupportedChatModelId = SupportedChatModel["id"];

export function findSupportedChatModel(modelId: string){
    return SUPPORTED_CHAT_MODELS.find((model) => model.id === modelId);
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

/** Pricing lookup for usage display/aggregation: supported, then retired models. */
export function findChatModelPricing(
    modelId: string,
): { provider: SupportedProvider; pricing: ModelPricing } | undefined {
    return (
        findSupportedChatModel(modelId) ??
        RETIRED_CHAT_MODELS.find((model) => model.id === modelId)
    );
}

export const DEFAULT_CHAT_MODEL_ID: SupportedChatModelId = "gpt-5.4";

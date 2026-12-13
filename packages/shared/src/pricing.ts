import { findByokModel } from "./byok-models";
import {
    RETIRED_CHAT_MODELS,
    findSupportedChatModel,
    type ModelPricing,
} from "./models";
import type { ProviderId } from "./providers";

export type ChatModelPricing = {
    provider: ProviderId;
    pricing: ModelPricing;
    /** "credits": CleoCode platform model. "byok": billed by the user's provider. */
    billing: "credits" | "byok";
};

/**
 * Pricing lookup for usage display/aggregation (never for credit billing,
 * which only accepts SUPPORTED_CHAT_MODELS): supported, then retired platform
 * models, then curated BYOK models. Undefined means "cost n/a" (unknown model,
 * custom BYOK id, or a BYOK model without a per-token price such as NVIDIA).
 */
export function findChatModelPricing(modelId: string): ChatModelPricing | undefined {
    const platform =
        findSupportedChatModel(modelId) ??
        RETIRED_CHAT_MODELS.find((model) => model.id === modelId);
    if (platform) {
        return { provider: platform.provider, pricing: platform.pricing, billing: "credits" };
    }

    const byok = findByokModel(modelId);
    if (byok?.pricing) {
        return { provider: byok.provider, pricing: byok.pricing, billing: "byok" };
    }

    return undefined;
}

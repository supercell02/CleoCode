import { resolveByokModel } from "./byok-models";
import type { CatalogIndex } from "./catalog";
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
 * models, then BYOK models (catalog + overlay when a catalog is given, overlay
 * alone otherwise). Undefined means "cost n/a": unknown model, custom id, or a
 * BYOK model without a positive per-token price (NVIDIA trial, free tiers).
 */
export function findChatModelPricing(
    modelId: string,
    catalog?: CatalogIndex,
): ChatModelPricing | undefined {
    const platform =
        findSupportedChatModel(modelId) ??
        RETIRED_CHAT_MODELS.find((model) => model.id === modelId);
    if (platform) {
        return { provider: platform.provider, pricing: platform.pricing, billing: "credits" };
    }

    const byok = resolveByokModel(modelId, catalog);
    if (byok?.pricing) {
        return { provider: byok.provider, pricing: byok.pricing, billing: "byok" };
    }

    return undefined;
}

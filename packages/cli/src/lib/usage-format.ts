import {
    estimateCostUsd,
    findChatModelPricing,
    isByokModelId,
    type CatalogIndex,
    type UsageSummary,
} from "@CleoCode/shared";
import type { LanguageModelUsage } from "ai";

export type UsageTotals = {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens: number;
    /** Priced part only. */
    costUsd: number;
    /** Tokens without a known price (BYOK custom ids, NVIDIA trial…); part of totalTokens. */
    unpricedTokens?: number;
    /** Split by who bills it (BYOK Phase 5). */
    billing?: Pick<UsageSummary, "credits" | "byok">;
};

export function formatTokens(totalTokens: number): string {
    if (!Number.isFinite(totalTokens) || totalTokens <= 0) return "0";
    if (totalTokens < 1000) return `${Math.floor(totalTokens)}`;
    if (totalTokens < 1_000_000) {
        const k = totalTokens / 1000;
        return `${k.toFixed(1).replace(/\.0$/, "")}k`;
    }
    return `${(totalTokens / 1_000_000).toFixed(2)}M`;
}

export function formatUsd(costUsd: number): string {
    if (!Number.isFinite(costUsd) || costUsd <= 0) return "$0.0000";
    return `$${costUsd.toFixed(4)}`;
}

/** Cost part: `$0.0420`, `$0.0420 + n/a` (some unpriced), or `cost n/a` (all unpriced). */
export function formatCost(usage?: Pick<UsageTotals, "totalTokens" | "costUsd" | "unpricedTokens"> | null): string {
    const totalTokens = usage?.totalTokens ?? 0;
    const unpriced = usage?.unpricedTokens ?? 0;
    const costUsd = usage?.costUsd ?? 0;
    if (unpriced > 0 && unpriced >= totalTokens) return "cost n/a";
    if (unpriced > 0) return `${formatUsd(costUsd)} + n/a`;
    return formatUsd(costUsd);
}

export function formatUsageTotal(usage?: UsageTotals | null): string {
    return `${formatTokens(usage?.totalTokens ?? 0)} tok (${formatCost(usage)})`;
}

/**
 * Per-message usage for the bot footer. Returns null when usage is missing
 * (streaming, aborted, pre-feature history) or the model is unknown, so the
 * caller hides the footer segment instead of showing a misleading zero.
 */
export function getMessageUsage(
    model: string | undefined,
    usage: LanguageModelUsage | undefined,
    catalog?: CatalogIndex,
): UsageTotals | null {
    if (!model || !usage) return null;
    const inputTokens = usage.inputTokens;
    const outputTokens = usage.outputTokens;
    if (inputTokens == null || outputTokens == null) return null;

    const supported = findChatModelPricing(model, catalog);
    if (!supported) {
        // BYOK model without a price: still show the tokens ("cost n/a").
        if (!isByokModelId(model)) return null;
        const totalTokens = inputTokens + outputTokens;
        return { inputTokens, outputTokens, totalTokens, costUsd: 0, unpricedTokens: totalTokens };
    }

    return {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        costUsd: estimateCostUsd({ inputTokens, outputTokens }, supported.pricing),
    };
}

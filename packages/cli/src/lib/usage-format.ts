import {
    estimateCostUsd,
    findChatModelPricing,
    type CatalogIndex,
} from "@CleoCode/shared";
import type { LanguageModelUsage } from "ai";

export type UsageTotals = {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens: number;
    costUsd: number;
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

export function formatUsageTotal(usage?: UsageTotals | null): string {
    const totalTokens = usage?.totalTokens ?? 0;
    const costUsd = usage?.costUsd ?? 0;
    return `${formatTokens(totalTokens)} tok (${formatUsd(costUsd)})`;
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
    if (!supported) return null;

    return {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        costUsd: estimateCostUsd({ inputTokens, outputTokens }, supported.pricing),
    };
}

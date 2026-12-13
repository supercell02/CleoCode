/**
 * Usage totals split by who bills them (BYOK Phase 5.1). Used by the server
 * (session list, `/usage` history) and the CLI (status bar), so both always
 * agree.
 *
 * - "credits": CleoCode platform models, billed in CleoCode credits.
 * - "byok": the user's own providers; the estimate is informational only.
 * - Unpriced tokens (custom ids, NVIDIA trial, unknown prices) are counted but
 *   add nothing to the cost; displays show "+ n/a".
 *
 * Messages are skipped (never throw) when they have no usage, no model, or a
 * platform-style id CleoCode doesn't know (garbage or very old history).
 */
import { isByokModelId } from "./byok-models";
import type { CatalogIndex } from "./catalog";
import { estimateCostUsd } from "./usage";
import { findChatModelPricing } from "./pricing";

export type UsageMessage = {
    id: string;
    metadata?: {
        model?: string;
        billing?: "credits" | "byok";
        usage?: { inputTokens?: number | null; outputTokens?: number | null } | null;
    } | null;
};

export type UsageBucket = {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    /** Priced part only, rounded to 4 decimals. */
    costUsd: number;
    /** Tokens with no known price (included in totalTokens). */
    unpricedTokens: number;
};

export type ProviderUsage = UsageBucket & { provider: string };

export type UsageMessageSummary = {
    messageId: string;
    model: string;
    provider: string;
    billing: "credits" | "byok";
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    /** Rounded to 6 decimals; 0 when unpriced. */
    costUsd: number;
    priced: boolean;
};

export type UsageSummary = UsageBucket & {
    credits: UsageBucket;
    byok: UsageBucket & { byProvider: ProviderUsage[] };
    perMessage: UsageMessageSummary[];
};

function emptyBucket(): UsageBucket {
    return { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0, unpricedTokens: 0 };
}

function round(value: number, decimals: number): number {
    const factor = 10 ** decimals;
    return Math.round(value * factor) / factor;
}

/** Which way a message was billed: stored metadata, else inferred from the id. */
export function messageBilling(model: string, billing?: "credits" | "byok"): "credits" | "byok" {
    return billing ?? (isByokModelId(model) ? "byok" : "credits");
}

export function summarizeUsage(messages: readonly UsageMessage[], catalog?: CatalogIndex): UsageSummary {
    const raw = { all: 0, credits: 0, byok: 0 };
    const total = emptyBucket();
    const credits = emptyBucket();
    const byok = emptyBucket();
    const providers = new Map<string, UsageBucket & { raw: number }>();
    const perMessage: UsageMessageSummary[] = [];

    for (const message of messages) {
        const model = message.metadata?.model;
        const usage = message.metadata?.usage;
        if (!model || !usage) continue;
        const inputTokens = usage.inputTokens;
        const outputTokens = usage.outputTokens;
        if (typeof inputTokens !== "number" || typeof outputTokens !== "number") continue;
        if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens)) continue;

        const billing = messageBilling(model, message.metadata?.billing ?? undefined);
        const pricing = findChatModelPricing(model, catalog);
        // Unknown platform ids are noise; unknown BYOK ids are real but unpriced.
        if (!pricing && billing === "credits") continue;

        const provider = pricing?.provider ?? model.slice(0, model.indexOf(":"));
        const tokens = inputTokens + outputTokens;
        const rawCost = pricing ? estimateCostUsd({ inputTokens, outputTokens }, pricing.pricing) : 0;
        const unpriced = pricing ? 0 : tokens;

        const providerBucket =
            providers.get(provider) ?? { ...emptyBucket(), raw: 0 };
        for (const bucket of billing === "byok" ? [total, byok, providerBucket] : [total, credits]) {
            bucket.inputTokens += inputTokens;
            bucket.outputTokens += outputTokens;
            bucket.totalTokens += tokens;
            bucket.unpricedTokens += unpriced;
        }
        raw.all += rawCost;
        raw[billing] += rawCost;
        if (billing === "byok") {
            providerBucket.raw += rawCost;
            providers.set(provider, providerBucket);
        }

        perMessage.push({
            messageId: message.id,
            model,
            provider,
            billing,
            inputTokens,
            outputTokens,
            totalTokens: tokens,
            costUsd: round(rawCost, 6),
            priced: Boolean(pricing),
        });
    }

    total.costUsd = round(raw.all, 4);
    credits.costUsd = round(raw.credits, 4);
    byok.costUsd = round(raw.byok, 4);

    const byProvider: ProviderUsage[] = [...providers.entries()]
        .map(([provider, { raw: providerRaw, ...bucket }]) => ({ ...bucket, provider, costUsd: round(providerRaw, 4) }))
        .sort((a, b) => b.totalTokens - a.totalTokens);

    return { ...total, credits, byok: { ...byok, byProvider }, perMessage };
}

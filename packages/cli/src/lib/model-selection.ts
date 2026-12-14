/**
 * Model choice for the CLI (BYOK Phase 4.1, 4.2, 4.4): what `/models`
 * lists, the remembered choice in ~/.cleocode/config.json, and how BYOK
 * errors from the server are recognised. Pure apart from the config file
 * and the key index.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
    DEFAULT_CHAT_MODEL_ID,
    getModeDefinition,
    SUPPORTED_CHAT_MODELS,
    isByokModelId,
    isFreeChatModel,
    isValidModelId,
    listProviderModels,
    parseQualifiedModelId,
    resolveByokModel,
    resolveProvider,
    type CatalogIndex,
    type ModeType,
    type ProviderDefinition,
    type ResolvedByokModel,
} from "@CleoCode/shared";

import { hasKey, listConfiguredProviders } from "./key-store";
import { listKeyProviders } from "./key-providers";

// ---- /models list ----------------------------------------------------------

export type ModelListItem =
    | {
          kind: "platform";
          id: string;
          label: string;
          group: string;
          badges: string[];
          /** The company behind the model (openai, anthropic). */
          provider: string;
          /** Free for everyone (no credits): listed under "Free". */
          free?: boolean;
      }
    | {
          kind: "byok";
          id: string;
          label: string;
          group: string;
          badges: string[];
          provider: string;
          model: ResolvedByokModel;
      }
    | { kind: "custom"; id: string; label: string; group: string; badges: string[]; provider: ProviderDefinition }
    | { kind: "add-key"; id: string; label: string; group: string; badges: string[] };

function formatTokens(count: number): string {
    if (count >= 1_000_000) return `${Number((count / 1_000_000).toFixed(1))}M`;
    if (count >= 1_000) return `${Math.round(count / 1_000)}k`;
    return String(count);
}

function formatPrice(input: number, output: number): string {
    // Up to 4 decimals, no trailing zeros: $2.5, $0.15, $15, $0.075.
    const fmt = (value: number) => String(Number(value.toFixed(4)));
    return `$${fmt(input)}/$${fmt(output)}`;
}

/**
 * Badges: tools (or "chat only": can't read or edit files), reasoning,
 * context, price per 1M tokens in/out ("free" / "n/a").
 */
export function modelBadges(model: ResolvedByokModel, catalog: CatalogIndex | undefined): string[] {
    const badges: string[] = [];
    badges.push(model.supportsTools ? "tools" : "chat only");
    if (model.reasoningEfforts?.length || catalog?.model(model.id)?.model.reasoning) badges.push("reasoning");
    if (model.contextWindow) badges.push(formatTokens(model.contextWindow));
    if (model.pricing) {
        badges.push(formatPrice(model.pricing.inputUsdPerMillionTokens, model.pricing.outputUsdPerMillionTokens));
    } else {
        const cost = catalog?.model(model.id)?.model.cost;
        badges.push(cost && cost.input === 0 && cost.output === 0 ? "free" : "n/a");
    }
    if (model.status) badges.push(model.status);
    return badges;
}

/**
 * Everything `/models` shows: CleoCode models, then one section per provider
 * the user has a key for (featured models first, tool-less ones hidden in
 * BUILD mode, then "Custom model id…"), then "Add a provider key…".
 */
export function buildModelList(mode: ModeType, catalog: CatalogIndex | undefined): ModelListItem[] {
    const items: ModelListItem[] = SUPPORTED_CHAT_MODELS.map((model) => {
        const free = isFreeChatModel(model.id);
        return {
            kind: "platform" as const,
            id: model.id,
            label: free ? freeModelLabel(model.id, catalog) : model.id,
            group: free ? "Free" : "CleoCode credits",
            provider: model.provider,
            free,
            badges: [
                "tools",
                free ? "free" : formatPrice(model.pricing.inputUsdPerMillionTokens, model.pricing.outputUsdPerMillionTokens),
            ],
        };
    });

    const keyed = new Set(listConfiguredProviders());
    const providers = listKeyProviders(catalog).filter((provider) => keyed.has(provider.id) || hasKey(provider.id));
    for (const provider of providers) {
        const group = `Your key · ${provider.label}`;
        for (const model of listProviderModels(provider.id, catalog)) {
            if (getModeDefinition(mode).toolset === "full" && !model.supportsTools) continue;
            items.push({
                kind: "byok",
                id: model.id,
                label: model.label,
                group,
                badges: modelBadges(model, catalog),
                provider: provider.id,
                model,
            });
        }
        items.push({ kind: "custom", id: `custom:${provider.id}`, label: "Custom model id…", group, badges: [], provider });
    }

    items.push({
        kind: "add-key",
        id: "add-key",
        label: providers.length === 0 ? "Use your own provider key… (/keys)" : "Add another provider key… (/keys)",
        group: "",
        badges: [],
    });
    return items;
}

// ---- two-level /models: providers → models ---------------------------------

export type ProviderListItem =
    | {
          kind: "provider";
          /** Provider (company) id: openai, anthropic, nvidia… */
          id: string;
          label: string;
          /** Models shown for this provider in the current mode (custom entry not counted). */
          count: number;
          /** CleoCode-billed models among them. */
          creditsCount: number;
          /** True when the user has their own key for this provider. */
          hasKey: boolean;
          detail: string;
      }
    | { kind: "add-key"; id: string; label: string };

/** Key of the "Free" entry in the provider list. */
export const FREE_PROVIDER_KEY = "free";

/** Human name for a free model ("NVIDIA: Nemotron 3.5 Super VL"), else the id. */
function freeModelLabel(id: string, catalog: CatalogIndex | undefined): string {
    return resolveByokModel(`nvidia:${id}`, catalog)?.label ?? id;
}

/** Which provider (company) a model belongs to; free models go under "Free". */
export function providerKeyOf(item: ModelListItem): string | null {
    switch (item.kind) {
        case "platform":
            return item.free ? FREE_PROVIDER_KEY : item.provider;
        case "byok":
            return item.provider;
        case "custom":
            return item.provider.id;
        case "add-key":
            return null;
    }
}

/** Provider for a saved model id (`gpt-5.4` → openai, `nvidia:x` → nvidia). */
export function providerKeyOfModelId(id: string): string | undefined {
    if (isFreeChatModel(id)) return FREE_PROVIDER_KEY;
    return parseQualifiedModelId(id)?.provider ?? SUPPORTED_CHAT_MODELS.find((model) => model.id === id)?.provider;
}

/**
 * First level of `/models`: one entry per company (OpenAI, Anthropic,
 * NVIDIA…). CleoCode-billed models sit under their maker; with your own key
 * for the same company, both kinds share the entry. Then "Add a provider
 * key…". Built from `buildModelList`, so mode filtering and counts agree.
 */
export function buildProviderList(models: readonly ModelListItem[], catalog: CatalogIndex | undefined): ProviderListItem[] {
    const order: string[] = [];
    const stats = new Map<string, { count: number; credits: number; hasKey: boolean }>();
    let addKey: ModelListItem | undefined;
    for (const item of models) {
        if (item.kind === "add-key") {
            addKey = item;
            continue;
        }
        const key = providerKeyOf(item)!;
        if (!stats.has(key)) {
            order.push(key);
            stats.set(key, { count: 0, credits: 0, hasKey: false });
        }
        const entry = stats.get(key)!;
        if (item.kind === "platform") {
            entry.count++;
            if (!item.free) entry.credits++;
        } else {
            entry.hasKey = true;
            if (item.kind === "byok") entry.count++;
        }
    }

    const plural = (n: number) => `${n} model${n === 1 ? "" : "s"}`;
    // "Free" always first.
    order.sort((a, b) => Number(b === FREE_PROVIDER_KEY) - Number(a === FREE_PROVIDER_KEY));
    const result: ProviderListItem[] = order.map((key) => {
        const { count, credits, hasKey } = stats.get(key)!;
        if (key === FREE_PROVIDER_KEY) {
            return {
                kind: "provider",
                id: key,
                label: "Free",
                count,
                creditsCount: 0,
                hasKey: false,
                detail: `${plural(count)} · no credits needed`,
            };
        }
        const billing = credits > 0 && hasKey ? "CleoCode credits + your key" : hasKey ? "your key" : "CleoCode credits";
        return {
            kind: "provider",
            id: key,
            label: providerLabel(key, catalog),
            count,
            creditsCount: credits,
            hasKey,
            detail: `${plural(count)} · ${billing}`,
        };
    });
    if (addKey) result.push({ kind: "add-key", id: addKey.id, label: addKey.label });
    return result;
}

/** Billing tag for a row when its provider mixes CleoCode credits and your key. */
export function billingTag(item: ModelListItem): string | null {
    if (item.kind === "platform") return "credits";
    if (item.kind === "byok") return "your key";
    return null;
}

/** Second level: the models (and "Custom model id…") of one provider. */
export function modelsForProvider(models: readonly ModelListItem[], key: string): ModelListItem[] {
    return models.filter((item) => providerKeyOf(item) === key);
}

export function matchesProviderItem(item: ProviderListItem, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [item.label, item.id].some((text) => text.toLowerCase().includes(q));
}

export function matchesModelItem(item: ModelListItem, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [item.label, item.id, item.group].some((text) => text.toLowerCase().includes(q));
}

// ---- remembered choice (4.2) -------------------------------------------------

const CONFIG_DIR = join(homedir(), ".cleocode");
let configFile = join(CONFIG_DIR, "config.json");

export function setModelConfigFileForTests(path: string): void {
    configFile = path;
}

function readConfig(): Record<string, unknown> {
    try {
        if (!existsSync(configFile)) return {};
        const parsed = JSON.parse(readFileSync(configFile, "utf-8")) as unknown;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

/** Can this model be used right now (known platform model, or BYOK with a key)? */
export function isUsableModel(id: string, catalog: CatalogIndex | undefined): boolean {
    if (SUPPORTED_CHAT_MODELS.some((model) => model.id === id)) return true;
    const parsed = parseQualifiedModelId(id);
    if (!parsed || !hasKey(parsed.provider)) return false;
    return resolveByokModel(id, catalog) !== undefined;
}

/**
 * True when a BYOK model is known to lack tool calling. The server then sends
 * no tools, so in BUILD mode the model can only answer in text (no reading or
 * editing files). Platform models all support tools; custom ids are sent
 * without tools by the server (unverified), so they count as tool-less.
 */
export function lacksTools(id: string, catalog: CatalogIndex | undefined): boolean {
    if (!isByokModelId(id)) return false;
    const info = resolveByokModel(id, catalog);
    return info !== undefined && !info.supportsTools;
}

/** The remembered model, or the default when it is gone or its key was removed. */
export function loadPreferredModel(catalog: CatalogIndex | undefined): string {
    const saved = readConfig().model;
    return typeof saved === "string" && isUsableModel(saved, catalog) ? saved : DEFAULT_CHAT_MODEL_ID;
}

/** Merge `model` into config.json, keeping the user's other settings (apiUrl…). */
export function savePreferredModel(id: string): void {
    try {
        const dir = join(configFile, "..");
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
        const temp = `${configFile}.${process.pid}.tmp`;
        writeFileSync(temp, JSON.stringify({ ...readConfig(), model: id }, null, 2));
        renameSync(temp, configFile);
    } catch {
        // Not critical: the choice just isn't remembered.
    }
}

// ---- custom ids (D4) ---------------------------------------------------------

export function validateCustomModelId(providerId: string, modelId: string): string | null {
    const trimmed = modelId.trim();
    if (!trimmed) return "Enter a model id.";
    if (!isValidModelId(trimmed)) {
        return "Model ids use letters, digits and . _ - / : @ (no spaces, at most 200 characters).";
    }
    if (!parseQualifiedModelId(`${providerId}:${trimmed}`)) return "That model id is not valid for this provider.";
    return null;
}

/**
 * For providers with a `/models` key check (NVIDIA, OpenAI…), confirm the id
 * is listed. Returns null when listed or when the list can't be fetched.
 */
export async function checkCustomModelListed(
    provider: ProviderDefinition,
    apiKey: string,
    modelId: string,
    fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
    const check = provider.keyCheck;
    const url =
        provider.modelsUrl ??
        (check?.method === "GET" && check.auth === "bearer" && /\/models$/.test(check.url) ? check.url : undefined);
    if (!url) return null;
    try {
        const response = await fetchImpl(url, {
            headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) return null;
        const body = (await response.json()) as { data?: { id?: unknown }[] };
        if (!Array.isArray(body.data)) return null;
        return body.data.some((entry) => entry.id === modelId)
            ? null
            : `${provider.label} does not list "${modelId}" for your key.`;
    } catch {
        return null;
    }
}

// ---- BYOK errors (4.4) ---------------------------------------------------------

export type ByokErrorInfo = { code: string; message: string };

/** Error thrown by the CLI for BYOK problems found before or by the server. */
export class ByokError extends Error {
    constructor(
        readonly code: string,
        message: string,
    ) {
        super(message);
        this.name = "ByokError";
    }
}

/** Recognise `[byok_code] message` (stream errors) or a ByokError (HTTP 422). */
export function parseByokError(error: unknown): ByokErrorInfo | null {
    if (error instanceof ByokError) return { code: error.code, message: error.message };
    const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
    const match = /^\[(byok_[a-z_]+)\]\s*([\s\S]*)$/.exec(text.trim());
    return match ? { code: match[1]!, message: match[2]!.trim() } : null;
}

export function providerLabel(providerId: string, catalog: CatalogIndex | undefined): string {
    return resolveProvider(providerId, catalog)?.label ?? providerId;
}

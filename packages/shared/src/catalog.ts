/**
 * models.dev catalog: types, normalizer and safety rules (BYOK Phase 1b).
 *
 * Source: https://models.dev (MIT License, Copyright (c) 2025 models.dev).
 * The server bundles a normalized snapshot (packages/server/src/catalog) and
 * refreshes it; the CLI receives it from `GET /models/catalog`.
 *
 * Everything here is pure: no I/O. `normalizeModelsDev` never throws on bad
 * entries; it skips them and counts why, so one malformed model cannot break
 * the catalog (same approach as opencode's models-dev decoder).
 */

export const MODELS_DEV_V2_URL = "https://models.dev/experimental/v2.0/api.json";
export const CATALOG_SCHEMA_VERSION = 1;

/** Wire protocols the server can speak, as named by models.dev `api` keys. */
export const CATALOG_PROTOCOLS = [
    "chat-completions",
    "responses",
    "messages",
    "generate-content",
    "converse",
    "cohere-chat",
] as const;
export type CatalogProtocol = (typeof CATALOG_PROTOCOLS)[number];

/**
 * Fixed package allowlist per protocol. The server installs exactly these and
 * never loads a package named by the catalog at runtime.
 */
export const ALLOWED_PACKAGES: Readonly<Record<CatalogProtocol, readonly string[]>> = {
    "chat-completions": [
        "@ai-sdk/openai-compatible",
        "@ai-sdk/openai",
        "@ai-sdk/mistral",
        "@ai-sdk/xai",
        "@ai-sdk/groq",
        "@ai-sdk/deepseek",
        "@ai-sdk/togetherai",
        "@ai-sdk/deepinfra",
        "@ai-sdk/cerebras",
        "@ai-sdk/fireworks",
        "@ai-sdk/perplexity",
        "@ai-sdk/gateway",
        "@ai-sdk/azure",
    ],
    responses: ["@ai-sdk/openai", "@ai-sdk/azure", "@ai-sdk/xai"],
    // Not "@ai-sdk/google-vertex/anthropic": it has no apiKey setting and would
    // fall back to the server's own Google credentials.
    messages: ["@ai-sdk/anthropic"],
    "generate-content": ["@ai-sdk/google", "@ai-sdk/google-vertex"],
    converse: ["@ai-sdk/amazon-bedrock"],
    "cohere-chat": ["@ai-sdk/cohere"],
};

/**
 * Providers limited to some packages. Vertex keys are "express mode" API
 * keys, which only Gemini through `@ai-sdk/google-vertex` accepts; the
 * OpenAI-style `endpoints/openapi`, Meta and Mistral routes need Google Cloud
 * OAuth and would fail at request time.
 */
export const PROVIDER_PACKAGES: Readonly<Record<string, readonly string[]>> = {
    "google-vertex": ["@ai-sdk/google-vertex"],
};

/** Third-party packages that speak plain OpenAI chat-completions. */
export const PACKAGE_ALIASES: Readonly<Record<string, string>> = {
    "@openrouter/ai-sdk-provider": "@ai-sdk/openai-compatible",
};

/**
 * Providers whose base URL is a template, with the variables they may use and
 * the pattern each value must match before it is substituted (SSRF guard).
 */
export const TEMPLATE_VARIABLES: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
    azure: { AZURE_RESOURCE_NAME: /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/ },
    "amazon-bedrock": { AWS_REGION: /^[a-z]{2}(-gov)?-[a-z]+-\d{1,2}$/ },
    "google-vertex": {
        GOOGLE_VERTEX_PROJECT: /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/,
        GOOGLE_VERTEX_LOCATION: /^(global|[a-z]+-[a-z]+\d{1,2})$/,
        GOOGLE_VERTEX_ENDPOINT: /^([a-z]+-[a-z]+\d{1,2}-)?aiplatform\.googleapis\.com$/,
    },
};

export type CatalogApi = {
    protocol: CatalogProtocol;
    package: string;
    /** https URL; may contain `${VAR}` only for providers in TEMPLATE_VARIABLES. */
    baseURL: string;
};

export type CatalogReasoning = {
    efforts?: string[];
    /** Reasoning can be switched on/off. */
    toggle?: boolean;
    budget?: { min?: number; max?: number };
};

export type CatalogCost = {
    /** USD per 1M tokens. */
    input: number;
    output: number;
    cacheRead?: number;
};

export type CatalogModel = {
    id: string;
    name: string;
    status?: "alpha" | "beta";
    releaseDate?: string;
    tools: boolean;
    reasoning?: CatalogReasoning;
    /** Response field carrying reasoning text on openai-compatible APIs, e.g. `reasoning_content`. */
    reasoningField?: string;
    /** Request field for the output limit when it is not `max_tokens`. */
    maxTokensField?: string;
    limit?: { context?: number; input?: number; output?: number };
    /** Accepts image input. */
    vision?: boolean;
    cost?: CatalogCost;
    api: CatalogApi;
};

export type CatalogProvider = {
    id: string;
    name: string;
    doc?: string;
    /** Env var names that hold the provider's credentials (models.dev `env`). */
    env: string[];
    models: CatalogModel[];
};

export type Catalog = {
    schemaVersion: typeof CATALOG_SCHEMA_VERSION;
    source: string;
    generatedAt: string;
    providers: CatalogProvider[];
};

export type NormalizeStats = {
    providers: number;
    models: number;
    skipped: Record<string, number>;
};

/** models.dev provider ids, e.g. `openai`, `fireworks-ai`, `wafer.ai`. */
export const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/**
 * Provider model ids (catalog and custom): optional leading `~` (OpenRouter
 * aliases), then letters, digits and `. _ - / : @`; at most 200 chars. Blocks
 * whitespace, `?`, `#` and control characters; `..` is rejected separately.
 */
export const MODEL_ID_PATTERN = /^~?[A-Za-z0-9][A-Za-z0-9._\-/:@]{0,199}$/;

export function isValidModelId(id: string): boolean {
    return MODEL_ID_PATTERN.test(id) && !id.includes("..");
}

export function isValidProviderId(id: string): boolean {
    return PROVIDER_ID_PATTERN.test(id) && !id.includes("..");
}
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const FIELD_NAME_PATTERN = /^[a-z_]{1,64}$/;
const TEMPLATE_PATTERN = /\$\{([A-Za-z0-9_]+)\}/g;

/** Sample values for template variables that stand for a full host name. */
const TEMPLATE_SAMPLES: Readonly<Record<string, string>> = {
    GOOGLE_VERTEX_ENDPOINT: "aiplatform.googleapis.com",
};

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNonNegative(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function shortString(value: unknown, max = 200): string | undefined {
    return typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;
}

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".corp"];

/**
 * Accepts only public https hosts: no credentials, no IP literals, no
 * localhost/private suffixes, no non-default port. Template variables are
 * allowed only for providers listed in TEMPLATE_VARIABLES.
 */
export function checkBaseUrl(
    url: string,
    providerId: string,
): { ok: true; url: string } | { ok: false; reason: string } {
    const variables = [...url.matchAll(TEMPLATE_PATTERN)].map((match) => match[1]!);
    const allowed = TEMPLATE_VARIABLES[providerId];
    if (variables.length > 0) {
        if (!allowed) return { ok: false, reason: "template-not-allowed" };
        if (variables.some((name) => !(name in allowed))) {
            return { ok: false, reason: "template-variable-not-allowed" };
        }
    }
    if (url.includes("$") && url.replace(TEMPLATE_PATTERN, "").includes("$")) {
        return { ok: false, reason: "malformed-template" };
    }

    // Substitute a harmless sample so the rest of the URL can be validated.
    // A variable that is a whole host gets a realistic host (else the URL
    // would look like a bare local name and be rejected).
    const sample = url.replace(TEMPLATE_PATTERN, (_match, name: string) => TEMPLATE_SAMPLES[name] ?? "placeholder");
    let parsed: URL;
    try {
        parsed = new URL(sample);
    } catch {
        return { ok: false, reason: "invalid-url" };
    }

    if (parsed.protocol !== "https:") return { ok: false, reason: "not-https" };
    if (parsed.username || parsed.password) return { ok: false, reason: "credentials-in-url" };
    if (parsed.port && parsed.port !== "443") return { ok: false, reason: "non-default-port" };
    if (parsed.search || parsed.hash) return { ok: false, reason: "query-or-fragment" };

    const host = parsed.hostname.toLowerCase();
    if (host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^\d+$/.test(host)) {
        return { ok: false, reason: "ip-literal" };
    }
    if (host === "localhost" || !host.includes(".")) return { ok: false, reason: "local-host" };
    if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
        return { ok: false, reason: "private-suffix" };
    }

    return { ok: true, url: url.replace(/\/+$/, "") };
}

/** Allowed package for a protocol, after aliases; undefined when not served. */
export function resolveAllowedPackage(protocol: string, sdkPackage: unknown): string | undefined {
    if (!(CATALOG_PROTOCOLS as readonly string[]).includes(protocol)) return undefined;
    if (typeof sdkPackage !== "string") return undefined;
    const name = PACKAGE_ALIASES[sdkPackage] ?? sdkPackage;
    return ALLOWED_PACKAGES[protocol as CatalogProtocol].includes(name) ? name : undefined;
}

function pickApi(
    rawApi: unknown,
    recommended: unknown,
    providerId: string,
): { api: CatalogApi; compatibility?: Json } | { reason: string } {
    if (!isRecord(rawApi)) return { reason: "no-api" };

    const candidates: { api: CatalogApi; compatibility?: Json }[] = [];
    let lastReason = "no-allowed-api";
    for (const [protocol, entry] of Object.entries(rawApi)) {
        if (!isRecord(entry)) continue;
        const sdk = isRecord(entry.sdk) ? entry.sdk.aisdk : undefined;
        const pkg = resolveAllowedPackage(protocol, sdk);
        if (!pkg) continue;
        const onlyPackages = PROVIDER_PACKAGES[providerId];
        if (onlyPackages && !onlyPackages.includes(pkg)) {
            lastReason = "package-not-allowed-for-provider";
            continue;
        }
        const baseURL = shortString(entry.base_url, 500);
        if (!baseURL) {
            lastReason = "no-base-url";
            continue;
        }
        const checked = checkBaseUrl(baseURL, providerId);
        if (!checked.ok) {
            lastReason = `unsafe-url:${checked.reason}`;
            continue;
        }
        candidates.push({
            api: { protocol: protocol as CatalogProtocol, package: pkg, baseURL: checked.url },
            compatibility: isRecord(entry.compatibility) ? entry.compatibility : undefined,
        });
    }

    if (candidates.length === 0) return { reason: lastReason };
    return candidates.find((candidate) => candidate.api.protocol === recommended) ?? candidates[0]!;
}

function parseReasoning(raw: unknown): CatalogReasoning | undefined {
    if (!isRecord(raw) || raw.supported !== true) return undefined;
    const reasoning: CatalogReasoning = {};
    if (Array.isArray(raw.effort)) {
        const efforts = raw.effort.filter(
            (value): value is string => typeof value === "string" && /^[a-z]{1,16}$/.test(value),
        );
        if (efforts.length > 0) reasoning.efforts = efforts;
    }
    if (raw.toggle === true) reasoning.toggle = true;
    if (isRecord(raw.budget)) {
        const min = typeof raw.budget.min === "number" ? raw.budget.min : undefined;
        const max = typeof raw.budget.max === "number" ? raw.budget.max : undefined;
        if (min !== undefined || max !== undefined) reasoning.budget = { min, max };
    }
    return reasoning;
}

function parseCost(raw: unknown): CatalogCost | undefined {
    if (!isRecord(raw) || !isRecord(raw.text)) return undefined;
    const input = isRecord(raw.text.input) ? raw.text.input : undefined;
    const output = isRecord(raw.text.output) ? raw.text.output : undefined;
    const inputPrice = finiteNonNegative(input?.price);
    const outputPrice = finiteNonNegative(output?.price);
    if (inputPrice === undefined || outputPrice === undefined) return undefined;

    const cost: CatalogCost = { input: inputPrice, output: outputPrice };
    const cacheRead = isRecord(input?.cache) ? finiteNonNegative(input.cache.read) : undefined;
    if (cacheRead !== undefined) cost.cacheRead = cacheRead;
    return cost;
}

function parseLimit(raw: unknown): CatalogModel["limit"] {
    if (!isRecord(raw)) return undefined;
    const limit = {
        context: finiteNonNegative(raw.context),
        input: finiteNonNegative(raw.input),
        output: finiteNonNegative(raw.output),
    };
    return Object.values(limit).some((value) => value !== undefined) ? limit : undefined;
}

function parseModel(
    raw: unknown,
    providerId: string,
): { model: CatalogModel } | { reason: string } | undefined {
    if (!isRecord(raw)) return { reason: "not-object" };
    if (raw.type !== "chat") return undefined; // not a skip: other types are out of scope
    if (raw.status === "deprecated") return { reason: "deprecated" };

    const id = shortString(raw.id);
    if (!id || !isValidModelId(id)) return { reason: "bad-id" };

    const capabilities = isRecord(raw.capabilities) ? raw.capabilities : {};
    const picked = pickApi(raw.api, raw.recommended_api, providerId);
    if ("reason" in picked) return { reason: picked.reason };

    const model: CatalogModel = {
        id,
        name: shortString(raw.name) ?? id,
        tools: isRecord(capabilities.tools) && capabilities.tools.supported === true,
        api: picked.api,
    };

    if (raw.status === "alpha" || raw.status === "beta") model.status = raw.status;
    const releaseDate = shortString(raw.release_date, 10);
    if (releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) model.releaseDate = releaseDate;

    const reasoning = parseReasoning(capabilities.reasoning);
    if (reasoning) model.reasoning = reasoning;

    const reasoningField = shortString(picked.compatibility?.reasoning_field, 64);
    if (reasoningField && FIELD_NAME_PATTERN.test(reasoningField)) model.reasoningField = reasoningField;
    const maxTokensField = shortString(picked.compatibility?.max_tokens_field, 64);
    if (maxTokensField && FIELD_NAME_PATTERN.test(maxTokensField)) model.maxTokensField = maxTokensField;

    const limit = parseLimit(raw.limit);
    if (limit) model.limit = limit;

    const modalities = isRecord(raw.modalities) ? raw.modalities : undefined;
    if (
        Array.isArray(modalities?.input) &&
        modalities.input.some((value) => typeof value === "string" && value.startsWith("image"))
    ) {
        model.vision = true;
    }

    const cost = parseCost(raw.cost);
    if (cost) model.cost = cost;

    return { model };
}

/** Convert a raw models.dev v2 document into a validated, trimmed Catalog. */
export function normalizeModelsDev(
    raw: unknown,
    options: { source?: string; generatedAt?: string } = {},
): { catalog: Catalog; stats: NormalizeStats } {
    const skipped: Record<string, number> = {};
    const skip = (reason: string) => {
        skipped[reason] = (skipped[reason] ?? 0) + 1;
    };

    const providers: CatalogProvider[] = [];
    if (isRecord(raw)) {
        for (const [key, rawProvider] of Object.entries(raw)) {
            if (!isRecord(rawProvider)) {
                skip("provider:not-object");
                continue;
            }
            const id = shortString(rawProvider.id, 64) ?? key;
            if (!isValidProviderId(id)) {
                skip("provider:bad-id");
                continue;
            }

            const models: CatalogModel[] = [];
            const seen = new Set<string>();
            const rawModels = isRecord(rawProvider.models) ? rawProvider.models : {};
            for (const rawModel of Object.values(rawModels)) {
                const parsed = parseModel(rawModel, id);
                if (!parsed) continue;
                if ("reason" in parsed) {
                    skip(parsed.reason);
                    continue;
                }
                if (seen.has(parsed.model.id)) {
                    skip("duplicate-id");
                    continue;
                }
                seen.add(parsed.model.id);
                models.push(parsed.model);
            }
            if (models.length === 0) {
                skip("provider:no-usable-models");
                continue;
            }

            const env = Array.isArray(rawProvider.env)
                ? rawProvider.env.filter(
                      (name): name is string => typeof name === "string" && ENV_NAME_PATTERN.test(name),
                  )
                : [];
            const doc = shortString(rawProvider.doc, 500);
            const provider: CatalogProvider = {
                id,
                name: shortString(rawProvider.name, 100) ?? id,
                env,
                models: models.sort((a, b) => a.id.localeCompare(b.id)),
            };
            if (doc && doc.startsWith("https://")) provider.doc = doc;
            providers.push(provider);
        }
    }

    providers.sort((a, b) => a.id.localeCompare(b.id));
    return {
        catalog: {
            schemaVersion: CATALOG_SCHEMA_VERSION,
            source: options.source ?? MODELS_DEV_V2_URL,
            generatedAt: options.generatedAt ?? new Date().toISOString(),
            providers,
        },
        stats: {
            providers: providers.length,
            models: providers.reduce((sum, provider) => sum + provider.models.length, 0),
            skipped,
        },
    };
}

/** Checks a Catalog received over the wire or loaded from disk (shape only). */
export function isCatalog(value: unknown): value is Catalog {
    return (
        isRecord(value) &&
        value.schemaVersion === CATALOG_SCHEMA_VERSION &&
        typeof value.generatedAt === "string" &&
        Array.isArray(value.providers) &&
        value.providers.every(
            (provider) =>
                isRecord(provider) &&
                typeof provider.id === "string" &&
                Array.isArray(provider.models) &&
                Array.isArray(provider.env),
        )
    );
}

export type CatalogIndex = {
    catalog: Catalog;
    provider(id: string): CatalogProvider | undefined;
    /** Lookup by qualified id `provider:modelId`. */
    model(qualifiedId: string): { provider: CatalogProvider; model: CatalogModel } | undefined;
};

export function indexCatalog(catalog: Catalog): CatalogIndex {
    const providers = new Map(catalog.providers.map((provider) => [provider.id, provider]));
    const models = new Map<string, { provider: CatalogProvider; model: CatalogModel }>();
    for (const provider of catalog.providers) {
        for (const model of provider.models) {
            models.set(`${provider.id}:${model.id}`, { provider, model });
        }
    }
    return {
        catalog,
        provider: (id) => providers.get(id),
        model: (qualifiedId) => models.get(qualifiedId),
    };
}

/** Deterministic JSON: one model per line, so snapshot diffs stay readable. */
export function stringifyCatalog(catalog: Catalog): string {
    const lines: string[] = [];
    lines.push("{");
    lines.push(`"schemaVersion":${catalog.schemaVersion},`);
    lines.push(`"source":${JSON.stringify(catalog.source)},`);
    lines.push(`"generatedAt":${JSON.stringify(catalog.generatedAt)},`);
    lines.push(`"providers":[`);
    catalog.providers.forEach((provider, providerIndex) => {
        const { models, ...head } = provider;
        const headJson = JSON.stringify(head);
        lines.push(`${headJson.slice(0, -1)},"models":[`);
        models.forEach((model, modelIndex) => {
            lines.push(JSON.stringify(model) + (modelIndex < models.length - 1 ? "," : ""));
        });
        lines.push(`]}` + (providerIndex < catalog.providers.length - 1 ? "," : ""));
    });
    lines.push("]}");
    return lines.join("\n") + "\n";
}

/**
 * Server-side models.dev catalog (BYOK Phase 1b.5).
 *
 * - Boots from the bundled snapshot (src/catalog/models-snapshot.txt), so the
 *   catalog is never empty and never depends on models.dev being up.
 * - Refreshes from models.dev every 6 hours (opencode refreshes every 5 min;
 *   this runs on a shared server). Every refresh is normalized and validated
 *   with the same rules as the snapshot script; a failing or suspicious
 *   refresh keeps the last good catalog.
 * - Serves one pre-serialized body + ETag so `GET /models/catalog` is cheap.
 */
import {
    MODELS_DEV_V2_URL,
    indexCatalog,
    isCatalog,
    normalizeModelsDev,
    type Catalog,
    type CatalogIndex,
} from "@CleoCode/shared";

// Imported as text, not JSON: a typed 3 MB JSON import makes every `tsc` run
// (including the CLI's, through AppType) take about a minute. opencode does the same.
import snapshotText from "../catalog/models-snapshot.txt" with { type: "text" };

export const CATALOG_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30_000;
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;
export const MINIMUM_PROVIDERS = 250;
export const REQUIRED_PROVIDERS = [
    "openai",
    "anthropic",
    "google",
    "nvidia",
    "xai",
    "mistral",
    "groq",
    "deepseek",
] as const;
/** Reject a refresh that loses more than this share of models at once. */
const MAX_SHRINK_RATIO = 0.3;

type CatalogState = {
    catalog: Catalog;
    index: CatalogIndex;
    body: string;
    /** gzip of `body`, computed once per catalog. */
    gzip: Uint8Array<ArrayBuffer>;
    etag: string;
    origin: "snapshot" | "models.dev";
    loadedAt: Date;
};

function countModels(catalog: Catalog) {
    return catalog.providers.reduce((sum, provider) => sum + provider.models.length, 0);
}

function makeState(catalog: Catalog, origin: CatalogState["origin"]): CatalogState {
    const body = JSON.stringify(catalog);
    const hash = new Bun.CryptoHasher("sha256").update(body).digest("hex").slice(0, 32);
    return {
        catalog,
        index: indexCatalog(catalog),
        body,
        gzip: new Uint8Array(Bun.gzipSync(body)),
        etag: `"${hash}"`,
        origin,
        loadedAt: new Date(),
    };
}

/** Throws with a reason when a catalog is unfit to serve. */
export function assertUsableCatalog(catalog: Catalog, previous?: Catalog): void {
    if (catalog.providers.length < MINIMUM_PROVIDERS) {
        throw new Error(`only ${catalog.providers.length} providers (expected >= ${MINIMUM_PROVIDERS})`);
    }
    const ids = new Set(catalog.providers.map((provider) => provider.id));
    const missing = REQUIRED_PROVIDERS.filter((id) => !ids.has(id));
    if (missing.length > 0) throw new Error(`required providers missing: ${missing.join(", ")}`);
    if (previous) {
        const before = countModels(previous);
        const after = countModels(catalog);
        if (after < before * (1 - MAX_SHRINK_RATIO)) {
            throw new Error(`model count dropped from ${before} to ${after}`);
        }
    }
}

function loadSnapshot(): CatalogState {
    const parsed: unknown = JSON.parse(snapshotText);
    if (!isCatalog(parsed)) {
        throw new Error("Bundled models.dev snapshot is malformed; run `bun run catalog:update`.");
    }
    return makeState(parsed, "snapshot");
}

let state: CatalogState = loadSnapshot();
let refreshing: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

export function getCatalog(): Catalog {
    return state.catalog;
}

export function getCatalogIndex(): CatalogIndex {
    return state.index;
}

/** Pre-serialized response body (plain and gzip) and its strong ETag. */
export function getCatalogResponse(): { body: string; gzip: Uint8Array<ArrayBuffer>; etag: string } {
    return { body: state.body, gzip: state.gzip, etag: state.etag };
}

export function getCatalogStatus() {
    return {
        origin: state.origin,
        loadedAt: state.loadedAt.toISOString(),
        generatedAt: state.catalog.generatedAt,
        providers: state.catalog.providers.length,
        models: countModels(state.catalog),
    };
}

async function downloadModelsDev(fetchImpl: typeof fetch): Promise<unknown> {
    const response = await fetchImpl(MODELS_DEV_V2_URL, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: "application/json" },
    });
    if (!response.ok) throw new Error(`models.dev returned ${response.status}`);
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > MAX_DOWNLOAD_BYTES) throw new Error(`models.dev response too large (${length} bytes)`);
    const text = await response.text();
    if (text.length > MAX_DOWNLOAD_BYTES) throw new Error("models.dev response too large");
    return JSON.parse(text);
}

/**
 * Fetch, normalize and validate a fresh catalog; keep the current one on any
 * failure. Concurrent callers share one refresh. Returns whether it swapped.
 */
export function refreshCatalog(fetchImpl: typeof fetch = fetch): Promise<boolean> {
    if (refreshing) return refreshing.then(() => false);

    let swapped = false;
    refreshing = (async () => {
        try {
            const raw = await downloadModelsDev(fetchImpl);
            const { catalog } = normalizeModelsDev(raw, { source: MODELS_DEV_V2_URL });
            assertUsableCatalog(catalog, state.catalog);
            const next = makeState(catalog, "models.dev");
            if (next.etag !== state.etag) {
                state = next;
                swapped = true;
            }
        } catch (error) {
            console.warn(
                "models.dev catalog refresh failed; keeping the current catalog:",
                error instanceof Error ? error.message : error,
            );
        }
    })().finally(() => {
        refreshing = null;
    });

    return refreshing.then(() => swapped);
}

/**
 * Start periodic refreshes (first one shortly after boot). Disabled with
 * CATALOG_REFRESH=off (tests, offline development).
 */
export function startCatalogRefresh(): void {
    if (timer || process.env.CATALOG_REFRESH === "off") return;
    setTimeout(() => void refreshCatalog(), 10_000).unref?.();
    timer = setInterval(() => void refreshCatalog(), CATALOG_REFRESH_INTERVAL_MS);
    timer.unref?.();
}

/** Test helper: restore the bundled snapshot. */
export function resetCatalogForTests(): void {
    state = loadSnapshot();
}

/**
 * CLI copy of the models.dev catalog (BYOK Phase 1b.6).
 *
 * The server serves the normalized catalog at `GET /models/catalog` (login
 * required, ETag). The CLI caches the last good copy at
 * ~/.cleocode/catalog.json so the model list and cost display work offline and
 * at startup, then revalidates once per launch with If-None-Match (a 304 costs
 * almost nothing).
 *
 * The catalog is public data (models, prices, base URLs): no secrets here.
 * Without a cached catalog, lookups fall back to the curated overlay
 * (shared byok-models.ts), so nothing breaks before the first fetch.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { useSyncExternalStore } from "react";
import { indexCatalog, isCatalog, type Catalog, type CatalogIndex } from "@CleoCode/shared";

import { getAuthForOrigin } from "./auth";
import { getApiOrigin, resolveApiUrl } from "./config";

const CACHE_DIR = join(homedir(), ".cleocode");
const CACHE_FILE = join(CACHE_DIR, "catalog.json");
const FETCH_TIMEOUT_MS = 30_000;

type CacheFile = {
    /** Server origin the catalog came from; another origin means revalidate from scratch. */
    apiOrigin: string;
    etag: string | null;
    fetchedAt: string;
    catalog: Catalog;
};

type State = { index: CatalogIndex; etag: string | null; apiOrigin: string } | null;

let state: State | undefined;
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

function readCache(): State {
    try {
        const parsed = JSON.parse(readFileSync(CACHE_FILE, "utf-8")) as Partial<CacheFile>;
        if (typeof parsed.apiOrigin !== "string" || !isCatalog(parsed.catalog)) return null;
        return {
            index: indexCatalog(parsed.catalog),
            etag: typeof parsed.etag === "string" ? parsed.etag : null,
            apiOrigin: parsed.apiOrigin,
        };
    } catch {
        return null;
    }
}

function writeCache(data: CacheFile): void {
    if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 });
    // Write then rename, so a crash never leaves a half-written cache.
    const temp = `${CACHE_FILE}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(data));
    renameSync(temp, CACHE_FILE);
}

function currentState(): State {
    if (state === undefined) state = readCache();
    return state;
}

/** Cached catalog index, or undefined before the first successful fetch. */
export function getCatalogIndex(): CatalogIndex | undefined {
    return currentState()?.index;
}

export function subscribeCatalog(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** React: re-renders when a refresh brings a new catalog. */
export function useCatalogIndex(): CatalogIndex | undefined {
    return useSyncExternalStore(subscribeCatalog, getCatalogIndex, getCatalogIndex);
}

/**
 * Revalidate against the server. Needs a login for the configured origin;
 * never throws, never clears auth on its own (the shared client does that for
 * a 401 on the trusted origin). Resolves true when a new catalog was stored.
 */
export function refreshCatalog(apiUrl: string = resolveApiUrl()): Promise<boolean> {
    if (refreshing) return refreshing;

    refreshing = (async () => {
        const apiOrigin = getApiOrigin(apiUrl);
        const auth = getAuthForOrigin(apiOrigin);
        if (!auth) return false;

        const cached = currentState();
        const headers: Record<string, string> = {
            Authorization: `Bearer ${auth.token}`,
            Accept: "application/json",
        };
        if (cached?.etag && cached.apiOrigin === apiOrigin) headers["If-None-Match"] = cached.etag;

        try {
            const response = await fetch(new URL("/models/catalog", apiUrl), {
                headers,
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            });
            if (response.status === 304 || !response.ok) return false;

            const catalog: unknown = await response.json();
            if (!isCatalog(catalog)) return false;

            const etag = response.headers.get("etag");
            writeCache({ apiOrigin, etag, fetchedAt: new Date().toISOString(), catalog });
            state = { index: indexCatalog(catalog), etag, apiOrigin };
            for (const listener of listeners) listener();
            return true;
        } catch {
            return false; // offline or server down: keep the cached copy
        }
    })().finally(() => {
        refreshing = null;
    });

    return refreshing;
}

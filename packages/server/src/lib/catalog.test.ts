import { afterEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";

import {
    BYOK_MODELS,
    MODELS_DEV_V2_URL,
    findChatModelPricing,
    resolveByokModel,
    type Catalog,
} from "@CleoCode/shared";

import modelsRoute from "../routes/models";
import {
    REQUIRED_PROVIDERS,
    assertUsableCatalog,
    getCatalog,
    getCatalogIndex,
    getCatalogResponse,
    getCatalogStatus,
    refreshCatalog,
    resetCatalogForTests,
} from "./catalog";

afterEach(() => resetCatalogForTests());

/** Turn the normalized snapshot back into a minimal models.dev v2 document. */
function toRawModelsDev(catalog: Catalog, keepModels = Infinity) {
    return Object.fromEntries(
        catalog.providers.map((provider) => [
            provider.id,
            {
                id: provider.id,
                name: provider.name,
                env: provider.env,
                models: Object.fromEntries(
                    provider.models.slice(0, keepModels).map((model) => [
                        model.id,
                        {
                            id: model.id,
                            type: "chat",
                            name: model.name,
                            capabilities: { tools: { supported: model.tools } },
                            recommended_api: model.api.protocol,
                            api: {
                                [model.api.protocol]: {
                                    base_url: model.api.baseURL,
                                    sdk: { aisdk: model.api.package },
                                },
                            },
                        },
                    ]),
                ),
            },
        ]),
    );
}

function fakeFetch(body: unknown, status = 200): typeof fetch {
    return (async (url: string | URL | Request) => {
        expect(String(url)).toBe(MODELS_DEV_V2_URL);
        return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    }) as typeof fetch;
}

describe("bundled snapshot", () => {
    test("loads and is big enough", () => {
        const status = getCatalogStatus();
        expect(status.origin).toBe("snapshot");
        expect(status.providers).toBeGreaterThanOrEqual(250);
        expect(status.models).toBeGreaterThan(5000);
        expect(() => assertUsableCatalog(getCatalog())).not.toThrow();
    });

    test("has the Tier 1 providers", () => {
        for (const id of REQUIRED_PROVIDERS) expect(getCatalogIndex().provider(id)).toBeDefined();
    });

    test("every base URL is https", () => {
        for (const provider of getCatalog().providers) {
            for (const model of provider.models) expect(model.api.baseURL.startsWith("https://")).toBe(true);
        }
    });

    test("overlay drift: curated NVIDIA models are all in the catalog", () => {
        // A curated model that left models.dev still resolves (source "curated"),
        // but it usually means the overlay needs a look. NVIDIA is the overlay
        // with the most quirks, so it is checked strictly.
        const missing = BYOK_MODELS.filter((m) => m.provider === "nvidia" && !getCatalogIndex().model(m.id));
        expect(missing.map((m) => m.id)).toEqual([]);
    });

    test("pricing lookups use catalog + overlay", () => {
        const index = getCatalogIndex();
        // Overlay keeps DeepSeek peak pricing over the catalog's off-peak price.
        expect(findChatModelPricing("deepseek:deepseek-v4-pro", index)?.pricing).toEqual({
            inputUsdPerMillionTokens: 1.32,
            outputUsdPerMillionTokens: 3.96,
        });
        // NVIDIA trial models: cost n/a.
        expect(findChatModelPricing("nvidia:nvidia/nemotron-3-ultra-550b-a55b", index)).toBeUndefined();
        expect(resolveByokModel("nvidia:nvidia/nemotron-3-ultra-550b-a55b", index)?.supportsTools).toBe(false);
    });
});

describe("assertUsableCatalog", () => {
    test("rejects too few providers, missing Tier 1, and big shrinks", () => {
        const catalog = getCatalog();
        expect(() => assertUsableCatalog({ ...catalog, providers: catalog.providers.slice(0, 10) })).toThrow(
            /providers/,
        );
        expect(() =>
            assertUsableCatalog({ ...catalog, providers: catalog.providers.filter((p) => p.id !== "nvidia") }),
        ).toThrow(/nvidia/);
        const shrunk = {
            ...catalog,
            providers: catalog.providers.map((p) => ({ ...p, models: p.models.slice(0, 1) })),
        };
        expect(() => assertUsableCatalog(shrunk, catalog)).toThrow(/dropped/);
    });
});

describe("refreshCatalog", () => {
    test("swaps in a valid models.dev response", async () => {
        const before = getCatalogResponse().etag;
        // Same providers, fewer optional fields: a different body, not a big shrink.
        const swapped = await refreshCatalog(fakeFetch(toRawModelsDev(getCatalog())));
        expect(swapped).toBe(true);
        expect(getCatalogStatus().origin).toBe("models.dev");
        expect(getCatalogResponse().etag).not.toBe(before);
    });

    test.each([
        ["HTTP error", fakeFetch({}, 503)],
        ["invalid JSON", fakeFetch("{not json")],
        ["empty document", fakeFetch({})],
        ["big shrink", fakeFetch(toRawModelsDev(getCatalog(), 1))],
        [
            "network failure",
            (async () => {
                throw new Error("offline");
            }) as unknown as typeof fetch,
        ],
    ])("keeps the current catalog on %s", async (_name, fetchImpl) => {
        const before = getCatalogResponse().etag;
        expect(await refreshCatalog(fetchImpl)).toBe(false);
        expect(getCatalogResponse().etag).toBe(before);
        expect(getCatalogStatus().origin).toBe("snapshot");
    });
});

describe("GET /models/catalog", () => {
    const app = new Hono().route("/models", modelsRoute);

    test("200 with ETag and the catalog", async () => {
        const response = await app.request("/models/catalog");
        expect(response.status).toBe(200);
        expect(response.headers.get("etag")).toBe(getCatalogResponse().etag);
        expect(response.headers.get("cache-control")).toBe("private, no-cache");
        const body = (await response.json()) as Catalog;
        expect(body.providers.length).toBe(getCatalog().providers.length);
    });

    test("304 when If-None-Match matches (also weak and lists)", async () => {
        const { etag } = getCatalogResponse();
        for (const header of [etag, `W/${etag}`, `"other", ${etag}`]) {
            const response = await app.request("/models/catalog", { headers: { "If-None-Match": header } });
            expect(response.status).toBe(304);
            expect(await response.text()).toBe("");
        }
        const stale = await app.request("/models/catalog", { headers: { "If-None-Match": '"stale"' } });
        expect(stale.status).toBe(200);
    });

    test("gzip when accepted", async () => {
        const response = await app.request("/models/catalog", { headers: { "Accept-Encoding": "gzip, br" } });
        expect(response.headers.get("content-encoding")).toBe("gzip");
        const bytes = new Uint8Array(await response.arrayBuffer());
        expect(bytes.length).toBeLessThan(getCatalogResponse().body.length / 4);
        expect(new TextDecoder().decode(Bun.gunzipSync(bytes))).toBe(getCatalogResponse().body);
    });
});

import { Hono } from "hono";
import type { AuthenticatedEnv } from "../middleware/require-auth";
import { getCatalogResponse } from "../lib/catalog";

/**
 * `GET /models/catalog`: the normalized models.dev catalog (BYOK Phase 1b.5).
 * Login required. Strong ETag + If-None-Match → 304, gzip when accepted.
 * The CLI applies the CleoCode overlay itself (shared byok-models.ts).
 */
function matchesEtag(header: string | undefined, etag: string): boolean {
    if (!header) return false;
    return header.split(",").some((value) => {
        const tag = value.trim().replace(/^W\//, "");
        return tag === etag || tag === "*";
    });
}

const app = new Hono<AuthenticatedEnv>().get("/catalog", (c) => {
    const { body, gzip, etag } = getCatalogResponse();
    const headers: Record<string, string> = {
        ETag: etag,
        "Cache-Control": "private, no-cache",
        Vary: "Accept-Encoding",
    };

    if (matchesEtag(c.req.header("if-none-match"), etag)) {
        return c.body(null, 304, headers);
    }

    headers["Content-Type"] = "application/json; charset=utf-8";
    if (/\bgzip\b/.test(c.req.header("accept-encoding") ?? "")) {
        headers["Content-Encoding"] = "gzip";
        return c.body(gzip, 200, headers);
    }
    return c.body(body, 200, headers);
});

export default app;

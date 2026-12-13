import { describe, expect, test } from "bun:test";

import { createRateLimiter } from "./rate-limit";

describe("createRateLimiter", () => {
    test("allows up to the limit, then reports when to retry", () => {
        let time = 0;
        const limiter = createRateLimiter([{ limit: 3, windowMs: 60_000 }], () => time);
        expect([1, 2, 3].map(() => limiter.check("u1").ok)).toEqual([true, true, true]);
        time = 10_000;
        expect(limiter.check("u1")).toEqual({ ok: false, retryAfterSeconds: 50 });
        // Other users are unaffected.
        expect(limiter.check("u2").ok).toBe(true);
        // Rejected requests don't count: the window frees at 60s.
        time = 60_001;
        expect(limiter.check("u1").ok).toBe(true);
    });

    test("the strictest of several windows applies", () => {
        let time = 0;
        const limiter = createRateLimiter(
            [
                { limit: 2, windowMs: 1000 },
                { limit: 3, windowMs: 10_000 },
            ],
            () => time,
        );
        expect(limiter.check("u").ok).toBe(true);
        expect(limiter.check("u").ok).toBe(true);
        expect(limiter.check("u")).toEqual({ ok: false, retryAfterSeconds: 1 });
        time = 1500;
        expect(limiter.check("u").ok).toBe(true); // third in the 10s window
        time = 3000;
        expect(limiter.check("u")).toEqual({ ok: false, retryAfterSeconds: 7 });
    });
});

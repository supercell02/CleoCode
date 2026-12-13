/**
 * Small in-memory sliding-window rate limiter (BYOK Phase 6.4, F-06).
 *
 * BYOK chats cost CleoCode no credits, so without a limit the server is a free
 * relay: one account could push unlimited traffic through it. The limit is
 * per user and per process; with several server instances each one counts
 * separately (move this to Redis/Postgres when the server scales out).
 */
export type RateLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

export type RateLimiter = {
    check(key: string): RateLimitResult;
    reset(): void;
};

export type RateLimitWindow = { limit: number; windowMs: number };

/** Bound memory: drop idle keys once the map grows past this. */
const SWEEP_THRESHOLD = 10_000;

export function createRateLimiter(
    windows: readonly RateLimitWindow[],
    now: () => number = Date.now,
): RateLimiter {
    const longest = Math.max(...windows.map((w) => w.windowMs));
    const hits = new Map<string, number[]>();

    function sweep(time: number) {
        for (const [key, stamps] of hits) {
            if (stamps.length === 0 || stamps[stamps.length - 1]! <= time - longest) hits.delete(key);
        }
    }

    return {
        check(key) {
            const time = now();
            if (hits.size > SWEEP_THRESHOLD) sweep(time);

            const stamps = (hits.get(key) ?? []).filter((t) => t > time - longest);
            let retryAfterMs = 0;
            for (const { limit, windowMs } of windows) {
                const inWindow = stamps.filter((t) => t > time - windowMs);
                if (inWindow.length >= limit) {
                    // Free again when the oldest hit counted here leaves the window.
                    const oldest = inWindow[inWindow.length - limit]!;
                    retryAfterMs = Math.max(retryAfterMs, oldest + windowMs - time);
                }
            }
            if (retryAfterMs > 0) {
                hits.set(key, stamps);
                return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
            }
            stamps.push(time);
            hits.set(key, stamps);
            return { ok: true };
        },
        reset() {
            hits.clear();
        },
    };
}

function positiveInt(value: string | undefined, fallback: number): number {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Free models (CleoCode pays, the user doesn't) per user. Defaults: 20 a
 * minute, 300 an hour. Override with FREE_RATE_LIMIT_PER_MINUTE /
 * FREE_RATE_LIMIT_PER_HOUR.
 */
export const freeChatLimiter = createRateLimiter([
    { limit: positiveInt(process.env.FREE_RATE_LIMIT_PER_MINUTE, 20), windowMs: 60_000 },
    { limit: positiveInt(process.env.FREE_RATE_LIMIT_PER_HOUR, 300), windowMs: 3_600_000 },
]);

/**
 * BYOK chat requests per user. Defaults: 30 a minute (bursts of agent tool
 * steps are one request each) and 1,000 an hour. Override with
 * BYOK_RATE_LIMIT_PER_MINUTE / BYOK_RATE_LIMIT_PER_HOUR.
 */
export const byokChatLimiter = createRateLimiter([
    { limit: positiveInt(process.env.BYOK_RATE_LIMIT_PER_MINUTE, 30), windowMs: 60_000 },
    { limit: positiveInt(process.env.BYOK_RATE_LIMIT_PER_HOUR, 1000), windowMs: 3_600_000 },
]);

/**
 * Key check (BYOK Phase 3.2): one cheap, zero-token request straight from the
 * CLI to the provider (usually `GET /models`). The key never goes to the
 * CleoCode server just to be validated.
 */
import type { KeyCheck, ProviderDefinition } from "@CleoCode/shared";

import type { KeyStatus } from "./key-store";

export const KEY_CHECK_TIMEOUT_MS = 10_000;

export type KeyCheckResult = {
    status: KeyStatus | "unreachable";
    httpStatus?: number;
    message: string;
};

function authHeaders(check: KeyCheck, apiKey: string): Record<string, string> {
    switch (check.auth) {
        case "bearer":
            return { Authorization: `Bearer ${apiKey}` };
        case "x-api-key":
            return { "x-api-key": apiKey };
        case "x-goog-api-key":
            return { "x-goog-api-key": apiKey };
    }
}

/** Map the check's HTTP status to a key status (pure; tested). */
export function keyStatusFromHttp(status: number, label: string): KeyCheckResult {
    if (status >= 200 && status < 300) return { status: "valid", httpStatus: status, message: `${label} accepted the key.` };
    if (status === 401 || status === 403) {
        return { status: "invalid", httpStatus: status, message: `${label} rejected the key (HTTP ${status}).` };
    }
    if (status === 429) {
        return { status: "rate-limited", httpStatus: status, message: `${label} accepted the key but is rate-limiting it.` };
    }
    if (status === 402) {
        return { status: "no-credits", httpStatus: status, message: `${label} accepted the key, but the account has no credits.` };
    }
    return {
        status: "unchecked",
        httpStatus: status,
        message: `${label} answered HTTP ${status}; the key could not be confirmed.`,
    };
}

export async function checkProviderKey(
    provider: ProviderDefinition,
    apiKey: string,
    fetchImpl: typeof fetch = fetch,
): Promise<KeyCheckResult> {
    const check = provider.keyCheck;
    if (!check) {
        return { status: "unchecked", message: `${provider.label} has no key check; the key is used as is.` };
    }
    if (!check.url.startsWith("https://") || check.url.includes("${")) {
        return { status: "unchecked", message: "This provider's key check needs more details; skipped." };
    }

    try {
        const response = await fetchImpl(check.url, {
            method: check.method,
            headers: { Accept: "application/json", ...check.headers, ...authHeaders(check, apiKey) },
            redirect: "error",
            signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
        });
        await response.body?.cancel().catch(() => undefined);
        return keyStatusFromHttp(response.status, provider.label);
    } catch (error) {
        const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        return {
            status: "unreachable",
            message: timedOut ? `${provider.label} did not answer within 10 seconds.` : `Could not reach ${provider.label}.`,
        };
    }
}

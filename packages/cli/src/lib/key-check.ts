/**
 * Key check (BYOK Phase 3.2): one cheap, zero-token request straight from the
 * CLI to the provider (usually `GET /models`). The key never goes to the
 * CleoCode server just to be validated.
 */
import type { KeyCheck, ProviderDefinition } from "@CleoCode/shared";

import type { CredentialExtras, KeyStatus } from "./key-store";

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
        case "api-key":
            return { "api-key": apiKey };
    }
}

/**
 * Fill `${VAR}` in a key-check URL from the provider's credential fields
 * (each value must match its field pattern: SSRF guard). Undefined when a
 * value is missing or invalid.
 */
export function fillKeyCheckUrl(
    provider: ProviderDefinition,
    url: string,
    extras: CredentialExtras,
): string | undefined {
    let failed = false;
    const filled = url.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_match, variable: string) => {
        const field = provider.credentialFields.find((candidate) => candidate.templateVar === variable);
        const value = field ? (extras as Record<string, string | undefined>)[field.name] : undefined;
        if (!field || !value || !field.pattern.test(value)) {
            failed = true;
            return "";
        }
        return value;
    });
    return failed ? undefined : filled;
}

/** Map the check's HTTP status to a key status (pure; tested). */
export function keyStatusFromHttp(
    status: number,
    label: string,
    acceptedStatuses: readonly number[] = [],
): KeyCheckResult {
    if ((status >= 200 && status < 300) || acceptedStatuses.includes(status)) {
        return { status: "valid", httpStatus: status, message: `${label} accepted the key.` };
    }
    if (status === 401 || status === 403) {
        return { status: "invalid", httpStatus: status, message: `${label} rejected the key (HTTP ${status}).` };
    }
    if (status === 429) {
        return { status: "rate-limited", httpStatus: status, message: `${label} accepted the key but is rate-limiting it.` };
    }
    if (status === 402) {
        return { status: "no-credits", httpStatus: status, message: `${label} accepted the key, but the account has no credits.` };
    }
    if (status === 404 || status === 405) {
        // Plan 7.3: the derived `GET /models` guess doesn't exist here.
        return {
            status: "unchecked",
            httpStatus: status,
            message: `${label} has no key check endpoint; the key will be confirmed on your first message.`,
        };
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
    extras: CredentialExtras = {},
): Promise<KeyCheckResult> {
    const check = provider.keyCheck;
    if (!check) {
        return { status: "unchecked", message: `${provider.label} has no key check; the key is used as is.` };
    }
    const url = fillKeyCheckUrl(provider, check.url, extras);
    if (!url || !url.startsWith("https://")) {
        return { status: "unchecked", message: "This provider's key check needs more details; skipped." };
    }

    const send = async (withKey: boolean) => {
        const response = await fetchImpl(url, {
            method: check.method,
            headers: {
                Accept: "application/json",
                ...(check.body ? { "Content-Type": "application/json" } : {}),
                ...check.headers,
                ...(withKey ? authHeaders(check, apiKey) : {}),
            },
            ...(check.body ? { body: check.body } : {}),
            redirect: "error",
            signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
        });
        await response.body?.cancel().catch(() => undefined);
        return keyStatusFromHttp(response.status, provider.label, check.acceptedStatuses);
    };

    try {
        const result = await send(true);
        if (result.status !== "valid") return result;
        // Control: some endpoints (NVIDIA and OpenRouter /models) answer 200
        // without any key, so "accepted" would mean nothing. Same request,
        // no key: if that is "accepted" too, the key wasn't really checked.
        const control = await send(false);
        if (control.status === "valid") {
            return {
                status: "unchecked",
                httpStatus: result.httpStatus,
                message: `${provider.label} doesn't check keys on this endpoint; the key will be confirmed on your first message.`,
            };
        }
        return result;
    } catch (error) {
        const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        return {
            status: "unreachable",
            message: timedOut ? `${provider.label} did not answer within 10 seconds.` : `Could not reach ${provider.label}.`,
        };
    }
}

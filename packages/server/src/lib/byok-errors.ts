/**
 * Provider error mapping for BYOK requests (BYOK Phase 2.6, research §3.5).
 *
 * Two rules the CLI depends on:
 * - Never HTTP 401: the CLI treats 401 as "your CleoCode login expired" and
 *   logs the user out.
 * - Never HTTP 402: the CLI treats 402 as "buy CleoCode credits".
 *
 * Provider calls happen after the stream has started (status 200 is already
 * sent), so most provider errors reach the CLI as a stream error message.
 * Those messages start with `[code]` so the CLI can recognise them; errors
 * found before streaming use the HTTP status from the table below.
 *
 * Every message is passed through `redactSecrets` first.
 */
import { APICallError, RetryError } from "ai";

export type ByokProviderErrorCode =
    | "byok_invalid_key"
    | "byok_model_forbidden"
    | "byok_quota"
    | "byok_rate_limited"
    | "byok_model_not_found"
    | "byok_rejected"
    | "byok_provider_error"
    | "byok_provider_unreachable";

export type MappedByokError = {
    code: ByokProviderErrorCode;
    /** HTTP status when the error is returned before streaming. Never 401/402. */
    status: 422 | 429 | 502 | 504;
    message: string;
};

/** Patterns for key-like strings that must never be echoed back or logged. */
const SECRET_PATTERNS: readonly RegExp[] = [
    /\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, // OpenAI, Anthropic (sk-ant-...), many proxies
    /\bnvapi-[A-Za-z0-9_-]{8,}/g, // NVIDIA
    /\bxai-[A-Za-z0-9_-]{8,}/g, // xAI
    /\bgsk_[A-Za-z0-9]{8,}/g, // Groq
    /\bAIza[0-9A-Za-z_-]{20,}/g, // Google
    /\bhf_[A-Za-z0-9]{8,}/g, // Hugging Face
    /\b(ABSK|AKIA|ASIA)[A-Za-z0-9+/=]{12,}/g, // AWS
    /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    /([?&](key|api[_-]?key|token)=)[^&\s"']+/gi,
];

export function redactSecrets(text: string, knownSecrets: readonly string[] = []): string {
    let result = text;
    for (const secret of knownSecrets) {
        if (secret && secret.length >= 6) result = result.split(secret).join("[redacted]");
    }
    for (const pattern of SECRET_PATTERNS) {
        result = result.replace(pattern, (match, prefix?: string) =>
            typeof prefix === "string" && prefix.endsWith("=") ? `${prefix}[redacted]` : "[redacted]",
        );
    }
    return result;
}

function unwrap(error: unknown): unknown {
    if (RetryError.isInstance(error)) return error.lastError;
    return error;
}

function providerDetail(error: APICallError): string {
    const body = error.responseBody;
    if (typeof body === "string" && body.length > 0) {
        try {
            const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown; detail?: unknown };
            const candidate =
                (typeof parsed.error === "object" && parsed.error ? parsed.error.message : parsed.error) ??
                parsed.message ??
                parsed.detail;
            if (typeof candidate === "string" && candidate) return candidate;
        } catch {
            // not JSON: fall through
        }
        return body.slice(0, 300);
    }
    return error.message;
}

/**
 * Some providers answer a bad key with 403 instead of 401. NVIDIA sends
 * `403 {"detail":"Authorization failed"}` for an invalid or revoked key
 * (checked 2026-12-13), which would otherwise read as "no access to this model".
 */
const KEY_REJECTED_403 = /authori[sz]ation failed|invalid[\s_-]*(api[\s_-]*)?key|incorrect[\s_-]*api[\s_-]*key|api[\s_-]*key[\s_-]*(is\s+)?(invalid|not valid|expired|revoked)|unauthori[sz]ed|unauthenticated/i;

/** The provider's HTTP status behind an error (retries unwrapped), for logs. */
export function providerHttpStatus(error: unknown): number | undefined {
    const cause = unwrap(error);
    return APICallError.isInstance(cause) ? cause.statusCode : undefined;
}

/** Map any error from a BYOK provider call to a code, status and safe message. */
export function mapByokProviderError(
    error: unknown,
    providerLabel: string,
    knownSecrets: readonly string[] = [],
): MappedByokError {
    const cause = unwrap(error);
    const safe = (text: string) => redactSecrets(text, knownSecrets).slice(0, 500);

    if (APICallError.isInstance(cause)) {
        const status = cause.statusCode;
        const detail = safe(providerDetail(cause));
        switch (true) {
            case status === 401 || (status === 403 && KEY_REJECTED_403.test(detail)):
                return {
                    code: "byok_invalid_key",
                    status: 422,
                    message: `${providerLabel} rejected your key. Run /keys to update it.`,
                };
            case status === 403:
                return {
                    code: "byok_model_forbidden",
                    status: 422,
                    message: `${providerLabel} refused this request: your key may not have access to this model. ${detail}`,
                };
            case status === 402:
                return {
                    code: "byok_quota",
                    status: 422,
                    message: `${providerLabel} says your account is out of credits or quota. Check your ${providerLabel} billing.`,
                };
            case status === 429:
                return {
                    code: "byok_rate_limited",
                    status: 429,
                    message: `Rate-limited by ${providerLabel}. Wait a moment and try again. ${detail}`,
                };
            case status === 404:
                return {
                    code: "byok_model_not_found",
                    status: 422,
                    message: `${providerLabel} does not know this model. ${detail}`,
                };
            case status === 504:
                return { code: "byok_provider_unreachable", status: 504, message: `${providerLabel} timed out. ${detail}` };
            case status !== undefined && status >= 400 && status < 500:
                return { code: "byok_rejected", status: 422, message: `${providerLabel} rejected the request: ${detail}` };
            default:
                return { code: "byok_provider_error", status: 502, message: `${providerLabel} returned an error: ${detail}` };
        }
    }

    const message = cause instanceof Error ? cause.message : String(cause);
    return {
        code: "byok_provider_unreachable",
        status: 502,
        message: `Could not reach ${providerLabel}: ${safe(message)}`,
    };
}

/** Stream error text: `[code] message`. */
export function formatByokStreamError(mapped: MappedByokError): string {
    return `[${mapped.code}] ${mapped.message.trim()}`;
}

/**
 * Keeps BYOK keys and login tokens out of Sentry (BYOK Phase 6.1, F-02).
 *
 * Wired into every Sentry hook that carries data off the server:
 * errors (beforeSend), transactions (beforeSendTransaction), spans
 * (beforeSendSpan), logs (beforeSendLog) and breadcrumbs (beforeBreadcrumb).
 *
 * Rules:
 * - the credential, authorization and cookie headers become "[redacted]";
 * - any attribute/data key that looks like a secret holder (key, token,
 *   secret, password, credential, authorization, cookie) is redacted;
 * - every string value passes through `redactSecrets` (key-shaped strings).
 */
import { PROVIDER_CREDENTIAL_HEADER } from "@CleoCode/shared";

import { redactSecrets } from "./byok-errors";

const REDACTED = "[redacted]";
const SENSITIVE_HEADERS = new Set([PROVIDER_CREDENTIAL_HEADER, "authorization", "cookie", "set-cookie", "x-api-key"]);
const SENSITIVE_KEY = /(api[_-]?key|apikey|token|secret|password|credential|authorization|cookie)/i;
const MAX_DEPTH = 8;

type Bag = Record<string, unknown>;

function isBag(value: unknown): value is Bag {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSensitiveKey(key: string): boolean {
    const lower = key.toLowerCase();
    // Span/attribute names such as `http.request.header.authorization`.
    const last = lower.split(".").pop() ?? lower;
    return SENSITIVE_HEADERS.has(last) || SENSITIVE_HEADERS.has(lower) || SENSITIVE_KEY.test(last);
}

/** Deep-scrub a value: sensitive keys redacted, all strings run through redactSecrets. */
export function scrubValue(value: unknown, depth = 0): unknown {
    if (typeof value === "string") return redactSecrets(value);
    if (depth >= MAX_DEPTH) return value;
    if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
    if (isBag(value)) {
        for (const key of Object.keys(value)) {
            value[key] = isSensitiveKey(key) && value[key] != null ? REDACTED : scrubValue(value[key], depth + 1);
        }
    }
    return value;
}

type ScrubbableEvent = {
    request?: { headers?: unknown; cookies?: unknown; data?: unknown; query_string?: unknown; url?: string };
    message?: unknown;
    exception?: unknown;
    breadcrumbs?: unknown;
    extra?: unknown;
    contexts?: unknown;
    tags?: unknown;
    spans?: unknown;
    logentry?: unknown;
};

/** beforeSend / beforeSendTransaction. Mutates and returns the event. */
export function scrubSentryEvent<T>(event: T): T {
    const target = event as unknown as ScrubbableEvent;
    if (target.request) {
        if (target.request.cookies) target.request.cookies = REDACTED;
        scrubValue(target.request);
    }
    for (const field of ["message", "exception", "breadcrumbs", "extra", "contexts", "tags", "spans", "logentry"] as const) {
        if (target[field] !== undefined) target[field] = scrubValue(target[field]) as never;
    }
    return event;
}

/** beforeSendLog: message and attributes. */
export function scrubSentryLog<T extends { message?: unknown; attributes?: unknown }>(log: T): T {
    if (typeof log.message === "string") (log as { message: unknown }).message = redactSecrets(log.message);
    if (log.attributes) scrubValue(log.attributes);
    return log;
}

/** beforeSendSpan: span attributes/data. */
export function scrubSentrySpan<T extends { data?: unknown; description?: unknown }>(span: T): T {
    if (span.data) scrubValue(span.data);
    if (typeof span.description === "string") (span as { description: unknown }).description = redactSecrets(span.description);
    return span;
}

/** beforeBreadcrumb. */
export function scrubSentryBreadcrumb<T extends { message?: unknown; data?: unknown }>(breadcrumb: T): T {
    if (typeof breadcrumb.message === "string") {
        (breadcrumb as { message: unknown }).message = redactSecrets(breadcrumb.message);
    }
    if (breadcrumb.data) scrubValue(breadcrumb.data);
    return breadcrumb;
}

/**
 * The privacy half of the Sentry config, shared by `index.ts` and the test
 * that runs a real Sentry client over it.
 */
export const SENTRY_PRIVACY_OPTIONS = {
    // F-02 / BYOK 6.1: no IPs, headers or cookies by default…
    sendDefaultPii: false,
    // …and keys, tokens and key-shaped strings scrubbed from everything sent.
    beforeSend: scrubSentryEvent,
    beforeSendTransaction: scrubSentryEvent,
    beforeSendSpan: scrubSentrySpan,
    beforeSendLog: scrubSentryLog,
    beforeBreadcrumb: scrubSentryBreadcrumb,
} as const;

/**
 * Keeps BYOK keys out of Sentry. `sendDefaultPii: true` attaches request
 * headers to events, which would include the provider credential header.
 * Applied to errors (beforeSend) and transactions (beforeSendTransaction).
 */
import { PROVIDER_CREDENTIAL_HEADER } from "@CleoCode/shared";

import { redactSecrets } from "./byok-errors";

const SENSITIVE_HEADERS = new Set([PROVIDER_CREDENTIAL_HEADER, "authorization", "cookie"]);

type HeaderBag = Record<string, unknown> | undefined;

function scrubHeaders(headers: HeaderBag): void {
    if (!headers) return;
    for (const name of Object.keys(headers)) {
        if (SENSITIVE_HEADERS.has(name.toLowerCase())) headers[name] = "[redacted]";
    }
}

type ScrubbableEvent = {
    request?: { headers?: HeaderBag; cookies?: unknown };
    message?: string;
    exception?: { values?: { value?: string }[] };
    breadcrumbs?: { message?: string; data?: Record<string, unknown> }[];
};

export function scrubSentryEvent<T>(event: T): T {
    const target = event as unknown as ScrubbableEvent;
    scrubHeaders(target.request?.headers);
    if (target.request?.cookies) target.request.cookies = "[redacted]";
    if (typeof target.message === "string") target.message = redactSecrets(target.message);
    for (const value of target.exception?.values ?? []) {
        if (typeof value.value === "string") value.value = redactSecrets(value.value);
    }
    for (const crumb of target.breadcrumbs ?? []) {
        if (typeof crumb.message === "string") crumb.message = redactSecrets(crumb.message);
        if (crumb.data && typeof crumb.data.url === "string") crumb.data.url = redactSecrets(crumb.data.url);
    }
    return event;
}

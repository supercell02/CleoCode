import { afterAll, describe, expect, test } from "bun:test";
import * as Sentry from "@sentry/bun";

import { PROVIDER_CREDENTIAL_HEADER } from "@CleoCode/shared";

import { SENTRY_PRIVACY_OPTIONS, scrubSentryEvent, scrubSentryLog } from "./sentry-scrub";

const KEY = "nvapi-REALLOOKINGSECRET1234567890";
const CUSTOM_KEY = "zz-custom-secret-value-777";
const LOGIN = "login-token-abcdefghijkl";

describe("scrubbers", () => {
    test("event: headers, cookies, sensitive keys, key-shaped strings", () => {
        const event = scrubSentryEvent({
            request: {
                headers: {
                    [PROVIDER_CREDENTIAL_HEADER]: "eyJwcm92aWRlciI6Im52aWRpYSJ9",
                    Authorization: `Bearer ${LOGIN}`,
                    "user-agent": "cleocode",
                },
                cookies: { session: "abc" },
                url: `https://api.example.com/x?key=${CUSTOM_KEY}`,
            },
            exception: { values: [{ value: `provider said: invalid key ${KEY}` }] },
            extra: { nested: { apiKey: CUSTOM_KEY, note: `token ${KEY}` } },
        });
        const text = JSON.stringify(event);
        for (const secret of [KEY, CUSTOM_KEY, LOGIN, "eyJwcm92aWRlciI6Im52aWRpYSJ9"]) expect(text).not.toContain(secret);
        expect(event.request.headers["user-agent"]).toBe("cleocode");
        expect(event.request.cookies as unknown).toBe("[redacted]");
    });

    test("log: message and attributes", () => {
        const log = scrubSentryLog({
            message: `failed with ${KEY}`,
            attributes: { provider: "nvidia", credential: CUSTOM_KEY, "http.request.header.authorization": `Bearer ${LOGIN}` },
        });
        expect(JSON.stringify(log)).not.toMatch(/REALLOOKING|custom-secret|login-token/);
        expect(log.attributes.provider).toBe("nvidia");
    });
});

describe("real Sentry client with the production privacy options", () => {
    const envelopes: string[] = [];
    Sentry.init({
        dsn: "https://public@o0.ingest.sentry.io/0",
        enableLogs: true,
        tracesSampleRate: 1,
        ...SENTRY_PRIVACY_OPTIONS,
        transport: (options) =>
            Sentry.createTransport(options, async (request) => {
                envelopes.push(typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body));
                return { statusCode: 200 };
            }),
    });

    afterAll(async () => {
        await Sentry.close(1000);
    });

    test("captured exceptions, logs and breadcrumbs contain no key", async () => {
        Sentry.addBreadcrumb({ message: `called provider with ${KEY}`, data: { apiKey: CUSTOM_KEY } });
        Sentry.withScope((scope) => {
            scope.setExtra("credentialHeader", { [PROVIDER_CREDENTIAL_HEADER]: CUSTOM_KEY });
            scope.setContext("request-ish", { headers: { authorization: `Bearer ${LOGIN}` } });
            Sentry.captureException(new Error(`NVIDIA rejected ${KEY}`));
        });
        Sentry.logger.error(`BYOK failure ${KEY}`, { apiKey: CUSTOM_KEY, provider: "nvidia" });
        await Sentry.flush(2000);

        const all = envelopes.join("\n");
        expect(all).toContain("NVIDIA rejected"); // the event was really sent
        expect(all).toContain("BYOK failure"); // and the log
        for (const secret of [KEY, CUSTOM_KEY, LOGIN]) expect(all).not.toContain(secret);
    });
});

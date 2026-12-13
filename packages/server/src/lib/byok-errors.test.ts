import { describe, expect, test } from "bun:test";
import { APICallError, RetryError } from "ai";

import { providerHttpStatus, formatByokStreamError, mapByokProviderError, redactSecrets } from "./byok-errors";

function apiError(statusCode: number, responseBody = '{"error":{"message":"detail from provider"}}') {
    return new APICallError({ message: "failed", url: "https://api.example.com", requestBodyValues: {}, statusCode, responseBody });
}

describe("mapByokProviderError", () => {
    test.each([
        [401, "byok_invalid_key", 422],
        [403, "byok_model_forbidden", 422],
        [402, "byok_quota", 422],
        [429, "byok_rate_limited", 429],
        [404, "byok_model_not_found", 422],
        [400, "byok_rejected", 422],
        [422, "byok_rejected", 422],
        [500, "byok_provider_error", 502],
        [504, "byok_provider_unreachable", 504],
    ])("HTTP %i → %s (%i)", (status, code, httpStatus) => {
        const mapped = mapByokProviderError(apiError(status), "NVIDIA");
        expect(mapped.code).toBe(code as typeof mapped.code);
        expect(mapped.status).toBe(httpStatus as typeof mapped.status);
    });

    test("never 401 or 402", () => {
        for (let status = 400; status < 600; status++) {
            const mapped = mapByokProviderError(apiError(status), "X");
            expect([401, 402]).not.toContain(mapped.status);
        }
    });

    test("unwraps RetryError and network errors", () => {
        const retry = new RetryError({ message: "retries", reason: "maxRetriesExceeded", errors: [apiError(429)] });
        expect(mapByokProviderError(retry, "Groq").code).toBe("byok_rate_limited");
        expect(mapByokProviderError(new TypeError("fetch failed"), "Groq").code).toBe("byok_provider_unreachable");
    });

    test("invalid key message points at /keys and carries no detail", () => {
        const mapped = mapByokProviderError(apiError(401, '{"error":{"message":"Incorrect API key provided: sk-abcdef123456"}}'), "OpenAI");
        expect(mapped.message).toBe("OpenAI rejected your key. Run /keys to update it.");
    });

    test("provider detail is redacted", () => {
        const mapped = mapByokProviderError(
            apiError(400, '{"error":{"message":"bad request for key nvapi-SECRETSECRET123 and my-own-key-value"}}'),
            "NVIDIA",
            ["my-own-key-value"],
        );
        expect(mapped.message).not.toContain("SECRETSECRET");
        expect(mapped.message).not.toContain("my-own-key-value");
        expect(formatByokStreamError(mapped).startsWith("[byok_rejected] NVIDIA rejected the request:")).toBe(true);
    });
});

describe("403 that really means a bad key (NVIDIA)", () => {
    test("NVIDIA 'Authorization failed' → byok_invalid_key, not model access", () => {
        const mapped = mapByokProviderError(
            apiError(403, '{"status":403,"title":"Forbidden","detail":"Authorization failed"}'),
            "NVIDIA",
        );
        expect(mapped.code).toBe("byok_invalid_key");
        expect(mapped.status).toBe(422);
        expect(mapped.message).toContain("rejected your key");
    });

    test("a 403 about the model stays byok_model_forbidden", () => {
        const mapped = mapByokProviderError(
            apiError(403, '{"error":{"message":"You do not have access to model x"}}'),
            "OpenAI",
        );
        expect(mapped.code).toBe("byok_model_forbidden");
    });

    test("providerHttpStatus reads the status for logs", () => {
        expect(providerHttpStatus(apiError(403))).toBe(403);
        expect(providerHttpStatus(new Error("x"))).toBeUndefined();
    });
});

describe("redactSecrets", () => {
    test.each([
        "sk-proj-abcdefghijklmnop",
        "sk-ant-api03-abcdefghijkl",
        "nvapi-abcdefghijklmnop",
        "xai-abcdefghijklmnop",
        "gsk_abcdefghijklmnop",
        "AIzaSyA1234567890abcdefghijkl",
        "hf_abcdefghijklmnop",
        "AKIAABCDEFGHIJKLMNOP",
        "Bearer abc.def.ghijklmnop",
    ])("redacts %s", (secret) => {
        expect(redactSecrets(`before ${secret} after`)).toBe("before [redacted] after");
    });

    test("query string keys keep the parameter name", () => {
        expect(redactSecrets("https://x.example.com/v1?key=abc123&x=1")).toBe("https://x.example.com/v1?key=[redacted]&x=1");
    });

    test("known secrets are removed even without a known prefix", () => {
        expect(redactSecrets("echo plainsecret42!", ["plainsecret42!"])).toBe("echo [redacted]");
    });
});

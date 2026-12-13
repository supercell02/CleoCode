import { describe, expect, test } from "bun:test";

import {
    MAX_PROVIDER_CREDENTIAL_HEADER_BYTES,
    decodeProviderCredential,
    encodeProviderCredential,
} from "./byok-credential";

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");

describe("provider credential header", () => {
    test("round-trips", () => {
        const credential = { provider: "amazon-bedrock", apiKey: "ABSKtest-key-123456", region: "eu-central-1" };
        expect(decodeProviderCredential(encodeProviderCredential(credential))).toEqual({ ok: true, credential });
    });

    test("missing, oversized, not base64, not JSON", () => {
        expect(decodeProviderCredential(undefined)).toMatchObject({ ok: false, reason: "missing" });
        expect(decodeProviderCredential("A".repeat(MAX_PROVIDER_CREDENTIAL_HEADER_BYTES + 4))).toMatchObject({
            ok: false,
            reason: "too-large",
        });
        expect(decodeProviderCredential("not base64!")).toMatchObject({ ok: false, reason: "malformed" });
        expect(decodeProviderCredential(Buffer.from("{oops").toString("base64"))).toMatchObject({
            ok: false,
            reason: "malformed",
        });
    });

    test.each([
        ["bad region", { provider: "amazon-bedrock", apiKey: "secret-value-123", region: "us-east-1.evil.com" }, "region"],
        ["bad resource name", { provider: "azure", apiKey: "secret-value-123", resourceName: "evil.com/x" }, "resourceName"],
        ["short key", { provider: "openai", apiKey: "short" }, "apiKey"],
        ["unknown field", { provider: "openai", apiKey: "secret-value-123", baseURL: "https://evil.com" }, "credential"],
        ["bad provider", { provider: "Not Valid", apiKey: "secret-value-123" }, "provider"],
    ])("rejects %s without echoing values", (_name, value, field) => {
        const decoded = decodeProviderCredential(b64(value));
        expect(decoded.ok).toBe(false);
        if (decoded.ok) return;
        expect(decoded.reason).toBe("invalid");
        expect(decoded.message).toContain(field);
        expect(decoded.message).not.toContain("secret-value-123");
        expect(decoded.message).not.toContain("evil");
    });
});

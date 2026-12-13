/**
 * The per-request BYOK credential (decision D1: keys live on the user's
 * machine and travel with each request; the server never stores them).
 *
 * Wire format: header `x-cleocode-provider-credential` = base64(JSON), at most
 * 4 KB. The credential names its provider, and the server refuses to use it
 * for a model of another provider.
 */
import { z } from "zod";

import { isValidProviderId } from "./catalog";
import {
    API_KEY_PATTERN,
    AWS_REGION_PATTERN,
    AZURE_RESOURCE_NAME_PATTERN,
    GCP_LOCATION_PATTERN,
    GCP_PROJECT_PATTERN,
} from "./providers";

export const PROVIDER_CREDENTIAL_HEADER = "x-cleocode-provider-credential";
export const MAX_PROVIDER_CREDENTIAL_HEADER_BYTES = 4096;

export const providerCredentialSchema = z
    .object({
        provider: z.string().refine(isValidProviderId, "Invalid provider id"),
        apiKey: z.string().regex(API_KEY_PATTERN, "Invalid API key format"),
        region: z.string().regex(AWS_REGION_PATTERN, "Invalid AWS region").optional(),
        resourceName: z.string().regex(AZURE_RESOURCE_NAME_PATTERN, "Invalid Azure resource name").optional(),
        project: z.string().regex(GCP_PROJECT_PATTERN, "Invalid Google Cloud project").optional(),
        location: z.string().regex(GCP_LOCATION_PATTERN, "Invalid location").optional(),
    })
    .strict();

export type ProviderCredential = z.infer<typeof providerCredentialSchema>;

export function encodeProviderCredential(credential: ProviderCredential): string {
    return Buffer.from(JSON.stringify(providerCredentialSchema.parse(credential)), "utf8").toString("base64");
}

export type DecodedProviderCredential =
    | { ok: true; credential: ProviderCredential }
    | { ok: false; reason: "missing" | "too-large" | "malformed" | "invalid"; message: string };

/** Never includes the credential (or any part of it) in the failure message. */
export function decodeProviderCredential(header: string | undefined | null): DecodedProviderCredential {
    if (!header) return { ok: false, reason: "missing", message: "No provider key was sent." };
    if (header.length > MAX_PROVIDER_CREDENTIAL_HEADER_BYTES) {
        return { ok: false, reason: "too-large", message: "Provider credential header is too large." };
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(header)) {
        return { ok: false, reason: "malformed", message: "Provider credential header is not base64." };
    }

    let json: unknown;
    try {
        json = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    } catch {
        return { ok: false, reason: "malformed", message: "Provider credential header is not valid JSON." };
    }

    const parsed = providerCredentialSchema.safeParse(json);
    if (!parsed.success) {
        // Field names and rule messages only; never the values.
        const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".") || "credential"))];
        return { ok: false, reason: "invalid", message: `Invalid provider credential: ${fields.join(", ")}.` };
    }
    return { ok: true, credential: parsed.data };
}

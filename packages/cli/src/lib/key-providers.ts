/**
 * Data behind `/keys` (BYOK Phase 3.3): every provider the CLI can set up,
 * curated ("featured") first in their fixed order, then the rest A–Z, and a
 * one-line status for each. Pure apart from reading the key index.
 */
import {
    PROVIDER_IDS,
    deriveProvider,
    findProvider,
    getCleoCodeKeyEnvVar,
    type CatalogIndex,
    type ProviderDefinition,
} from "@CleoCode/shared";

import { getKeyEntry, maskKey, type KeyIndexEntry } from "./key-store";

export function listKeyProviders(catalog: CatalogIndex | undefined): ProviderDefinition[] {
    const byId = new Map<string, ProviderDefinition>();
    for (const provider of catalog?.catalog.providers ?? []) byId.set(provider.id, deriveProvider(provider));
    for (const id of PROVIDER_IDS) {
        if (!byId.has(id)) {
            const curated = findProvider(id);
            if (curated) byId.set(id, curated);
        }
    }

    const featured = PROVIDER_IDS.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
    const rest = [...byId.values()]
        .filter((provider) => !provider.curated)
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
    return [...featured, ...rest];
}

export function matchesProvider(provider: ProviderDefinition, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return provider.label.toLowerCase().includes(q) || provider.id.includes(q);
}

const STATUS_TEXT: Record<KeyIndexEntry["status"], string> = {
    valid: "",
    invalid: " (rejected)",
    "rate-limited": " (rate-limited)",
    "no-credits": " (no credits)",
    unchecked: " (not checked)",
};

/** e.g. `not set`, `set ••••1a2b`, `set ••••1a2b (rejected)`, `env NVIDIA_API_KEY`. */
export function describeKeyStatus(providerId: string, env: NodeJS.ProcessEnv = process.env): string {
    const entry = getKeyEntry(providerId);
    if (entry) {
        const where = entry.source === "env" ? `env ${entry.envVar}` : `set ${entry.hint ? maskKey(`xxxxxxxx${entry.hint}`) : "••••"}`;
        return `${where}${STATUS_TEXT[entry.status]}`;
    }
    const fallback = getCleoCodeKeyEnvVar(providerId);
    if (env[fallback]?.trim()) return `env ${fallback}`;
    return "not set";
}

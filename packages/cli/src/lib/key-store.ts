/**
 * Bring-your-own-key store on the user's machine (BYOK Phase 3.1, decision D1).
 *
 * - The API key lives in the OS credential store via `Bun.secrets`
 *   (macOS Keychain, Windows Credential Manager, Linux libsecret), under
 *   service `dev.cleocode.cli`, name `byok:<providerId>`.
 * - `~/.cleocode/keys.json` is a non-secret index: which providers are set
 *   up, the key's last 4 characters, extra fields (region, resource name…),
 *   the last check result, and where the key comes from. The keychain has no
 *   "list" call, so the index is what `/keys` and `/models` read.
 * - Source "env": the user agreed to use a key from an env var (3.3a). Only
 *   the variable *name* is stored; the value is read when needed.
 * - `CLEOCODE_<PROVIDER>_API_KEY` is a read-only fallback (no keychain, CI).
 * - Keys are read once per session and cached in memory (Bun.secrets is slow).
 *
 * There is no plaintext file fallback.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { useSyncExternalStore } from "react";
import {
    getCleoCodeKeyEnvVar,
    isValidProviderId,
    providerCredentialSchema,
    type ProviderCredential,
} from "@CleoCode/shared";

export const KEYCHAIN_SERVICE = "dev.cleocode.cli";

export type KeyStatus = "valid" | "invalid" | "rate-limited" | "no-credits" | "unchecked";

export type CredentialExtras = Partial<Pick<ProviderCredential, "region" | "resourceName" | "project" | "location">>;

export type KeyIndexEntry = {
    /** "keychain": stored by CleoCode. "env": the user chose an env var. */
    source: "keychain" | "env";
    /** Env var name when source is "env". */
    envVar?: string;
    /** Last 4 characters of the key, for display. */
    hint: string;
    extras?: CredentialExtras;
    status: KeyStatus;
    checkedAt?: string;
    updatedAt: string;
};

type KeyIndex = { version: 1; providers: Record<string, KeyIndexEntry> };

export type SecretsBackend = {
    get(options: { service: string; name: string }): Promise<string | null>;
    set(options: { service: string; name: string; value: string }): Promise<void>;
    delete(options: { service: string; name: string }): Promise<boolean>;
};

export class KeychainUnavailableError extends Error {
    constructor(cause: unknown) {
        super(
            "No system keychain is available to store the key. On Linux, install and start a Secret Service " +
                "(e.g. gnome-keyring). Alternatively set the CLEOCODE_<PROVIDER>_API_KEY environment variable.",
        );
        this.name = "KeychainUnavailableError";
        this.cause = cause;
    }
}

let backend: SecretsBackend = Bun.secrets;
let storeDir = join(homedir(), ".cleocode");
let index: KeyIndex | undefined;
const keyCache = new Map<string, string | null>();
const listeners = new Set<() => void>();
let version = 0;

/** Test hook: swap the keychain and the folder holding keys.json. */
export function configureKeyStoreForTests(options: { backend?: SecretsBackend; dir?: string }): void {
    if (options.backend) backend = options.backend;
    if (options.dir) storeDir = options.dir;
    index = undefined;
    keyCache.clear();
}

function indexFile() {
    return join(storeDir, "keys.json");
}

function secretName(providerId: string) {
    return `byok:${providerId}`;
}

function loadIndex(): KeyIndex {
    if (index) return index;
    try {
        const parsed = JSON.parse(readFileSync(indexFile(), "utf-8")) as Partial<KeyIndex>;
        const providers: Record<string, KeyIndexEntry> = {};
        if (parsed.version === 1 && parsed.providers && typeof parsed.providers === "object") {
            for (const [id, entry] of Object.entries(parsed.providers)) {
                if (isValidProviderId(id) && entry && typeof entry === "object") providers[id] = entry;
            }
        }
        index = { version: 1, providers };
    } catch {
        index = { version: 1, providers: {} };
    }
    return index;
}

function saveIndex(next: KeyIndex): void {
    if (!existsSync(storeDir)) mkdirSync(storeDir, { recursive: true, mode: 0o700 });
    const temp = `${indexFile()}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(temp, indexFile());
    index = next;
    version += 1;
    for (const listener of listeners) listener();
}

function assertProvider(providerId: string) {
    if (!isValidProviderId(providerId)) throw new Error(`Invalid provider id: ${providerId}`);
}

/** `••••1a2b` (or `••••` for very short keys). Never more than 4 characters. */
export function maskKey(key: string): string {
    return key.length >= 12 ? `••••${key.slice(-4)}` : "••••";
}

function keyHint(key: string): string {
    return key.length >= 12 ? key.slice(-4) : "";
}

export function getKeyEntry(providerId: string): KeyIndexEntry | undefined {
    return loadIndex().providers[providerId];
}

/** Providers set up through /keys (the index). CLEOCODE_* fallbacks are checked per provider by hasKey. */
export function listConfiguredProviders(): string[] {
    return Object.keys(loadIndex().providers).sort();
}

/** The read-only env fallback, if set. */
function envFallback(providerId: string): string | undefined {
    const value = process.env[getCleoCodeKeyEnvVar(providerId)];
    return value && value.trim() ? value.trim() : undefined;
}

/** Resolve the API key: index source, then the CLEOCODE_* env fallback. Cached per session. */
export async function getKey(providerId: string): Promise<string | null> {
    assertProvider(providerId);
    if (keyCache.has(providerId)) return keyCache.get(providerId)!;

    const entry = getKeyEntry(providerId);
    let key: string | null = null;
    if (entry?.source === "env" && entry.envVar) {
        key = process.env[entry.envVar]?.trim() || null;
    } else if (entry?.source === "keychain") {
        try {
            key = await backend.get({ service: KEYCHAIN_SERVICE, name: secretName(providerId) });
        } catch {
            key = null; // keychain locked or missing: fall through to the env fallback
        }
    }
    key = key || envFallback(providerId) || null;
    keyCache.set(providerId, key);
    return key;
}

export function hasKey(providerId: string): boolean {
    return getKeyEntry(providerId) !== undefined || envFallback(providerId) !== undefined;
}

/** Store a key in the keychain (validated first). Throws KeychainUnavailableError. */
export async function setKey(providerId: string, apiKey: string, extras: CredentialExtras = {}): Promise<void> {
    assertProvider(providerId);
    const key = apiKey.trim();
    providerCredentialSchema.parse({ provider: providerId, apiKey: key, ...extras });

    try {
        await backend.set({ service: KEYCHAIN_SERVICE, name: secretName(providerId), value: key });
    } catch (error) {
        throw new KeychainUnavailableError(error);
    }
    keyCache.set(providerId, key);
    const current = loadIndex();
    saveIndex({
        version: 1,
        providers: {
            ...current.providers,
            [providerId]: {
                source: "keychain",
                hint: keyHint(key),
                ...(Object.keys(extras).length > 0 ? { extras } : {}),
                status: "unchecked",
                updatedAt: new Date().toISOString(),
            },
        },
    });
}

/** Use a key from an env var the user approved (3.3a). Stores only the name. */
export function adoptEnvKey(providerId: string, envVar: string, extras: CredentialExtras = {}): void {
    assertProvider(providerId);
    const value = process.env[envVar]?.trim();
    if (!value) throw new Error(`${envVar} is not set.`);
    providerCredentialSchema.parse({ provider: providerId, apiKey: value, ...extras });

    keyCache.set(providerId, value);
    const current = loadIndex();
    saveIndex({
        version: 1,
        providers: {
            ...current.providers,
            [providerId]: {
                source: "env",
                envVar,
                hint: keyHint(value),
                ...(Object.keys(extras).length > 0 ? { extras } : {}),
                status: "unchecked",
                updatedAt: new Date().toISOString(),
            },
        },
    });
}

export async function deleteKey(providerId: string): Promise<void> {
    assertProvider(providerId);
    const entry = getKeyEntry(providerId);
    if (entry?.source === "keychain") {
        try {
            await backend.delete({ service: KEYCHAIN_SERVICE, name: secretName(providerId) });
        } catch {
            // Already gone or keychain unavailable: still drop it from the index.
        }
    }
    keyCache.delete(providerId);
    const { [providerId]: _removed, ...rest } = loadIndex().providers;
    saveIndex({ version: 1, providers: rest });
}

export function setKeyStatus(providerId: string, status: KeyStatus): void {
    const entry = getKeyEntry(providerId);
    if (!entry) return;
    const current = loadIndex();
    saveIndex({
        version: 1,
        providers: {
            ...current.providers,
            [providerId]: { ...entry, status, checkedAt: new Date().toISOString() },
        },
    });
}

/** Full credential for a request (Phase 4 sends it in the header), or null. */
export async function getCredential(providerId: string): Promise<ProviderCredential | null> {
    const apiKey = await getKey(providerId);
    if (!apiKey) return null;
    const parsed = providerCredentialSchema.safeParse({
        provider: providerId,
        apiKey,
        ...(getKeyEntry(providerId)?.extras ?? {}),
    });
    return parsed.success ? parsed.data : null;
}

/** First of the provider's env vars that is set, for the opt-in prompt (3.3a). */
export function detectEnvKey(envVars: readonly string[]): string | undefined {
    return envVars.find((name) => Boolean(process.env[name]?.trim()));
}

export function subscribeKeyStore(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** React: re-render when keys change. Returns a counter; read entries with getKeyEntry. */
export function useKeyStoreVersion(): number {
    return useSyncExternalStore(subscribeKeyStore, () => version, () => version);
}

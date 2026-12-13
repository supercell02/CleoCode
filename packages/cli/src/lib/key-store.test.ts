import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { findProvider } from "@CleoCode/shared";

import { blockedEnvNames, scrubbedEnv } from "./child-env";
import { checkProviderKey, keyStatusFromHttp } from "./key-check";
import { describeKeyStatus, listKeyProviders, matchesProvider } from "./key-providers";
import {
    KEYCHAIN_SERVICE,
    KeychainUnavailableError,
    adoptEnvKey,
    configureKeyStoreForTests,
    deleteKey,
    detectEnvKey,
    getCredential,
    getKey,
    getKeyEntry,
    hasKey,
    listConfiguredProviders,
    maskKey,
    setKey,
    setKeyStatus,
    type SecretsBackend,
} from "./key-store";

// ---- fake keychain + temp folder (never the real ones) ---------------------
const vault = new Map<string, string>();
let gets = 0;
let failSet = false;
const fakeBackend: SecretsBackend = {
    async get({ service, name }) {
        gets += 1;
        return vault.get(`${service}/${name}`) ?? null;
    },
    async set({ service, name, value }) {
        if (failSet) throw new Error("no secret service");
        vault.set(`${service}/${name}`, value);
    },
    async delete({ service, name }) {
        return vault.delete(`${service}/${name}`);
    },
};

const dir = mkdtempSync(join(tmpdir(), "cleocode-keys-"));
const savedEnv = { ...process.env };

beforeEach(() => {
    vault.clear();
    gets = 0;
    failSet = false;
    rmSync(join(dir, "keys.json"), { force: true });
    configureKeyStoreForTests({ backend: fakeBackend, dir });
    process.env = { ...savedEnv };
});

afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    process.env = savedEnv;
});

const KEY = "nvapi-abcdefghijklmnop1a2b";

describe("key store", () => {
    test("set → keychain holds the key, index holds only non-secret data", async () => {
        await setKey("nvidia", KEY);
        expect(vault.get(`${KEYCHAIN_SERVICE}/byok:nvidia`)).toBe(KEY);

        const indexText = readFileSync(join(dir, "keys.json"), "utf-8");
        expect(indexText).not.toContain("abcdefghijklmnop");
        expect(getKeyEntry("nvidia")).toMatchObject({ source: "keychain", hint: "1a2b", status: "unchecked" });
        expect(listConfiguredProviders()).toEqual(["nvidia"]);
    });

    test("get reads the keychain once per session", async () => {
        await setKey("nvidia", KEY);
        configureKeyStoreForTests({ dir }); // new session, same files
        expect(await getKey("nvidia")).toBe(KEY);
        expect(await getKey("nvidia")).toBe(KEY);
        expect(gets).toBe(1);
    });

    test("extras are validated and stored in the index", async () => {
        await setKey("amazon-bedrock", "ABSKtestkey123456", { region: "eu-central-1" });
        expect(await getCredential("amazon-bedrock")).toEqual({
            provider: "amazon-bedrock",
            apiKey: "ABSKtestkey123456",
            region: "eu-central-1",
        });
        await expect(setKey("amazon-bedrock", "ABSKtestkey123456", { region: "evil.com" })).rejects.toThrow();
        await expect(setKey("openai", "short")).rejects.toThrow();
        await expect(setKey("Bad Id", KEY)).rejects.toThrow();
    });

    test("delete removes key and index entry", async () => {
        await setKey("openai", "sk-test-key-1234567890");
        await deleteKey("openai");
        expect(vault.size).toBe(0);
        expect(getKeyEntry("openai")).toBeUndefined();
        expect(await getKey("openai")).toBeNull();
    });

    test("no keychain → KeychainUnavailableError, nothing indexed", async () => {
        failSet = true;
        await expect(setKey("openai", "sk-test-key-1234567890")).rejects.toBeInstanceOf(KeychainUnavailableError);
        expect(getKeyEntry("openai")).toBeUndefined();
    });

    test("CLEOCODE_<ID>_API_KEY is a read-only fallback", async () => {
        process.env.CLEOCODE_FIREWORKS_AI_API_KEY = "fw-test-key-1234567890";
        expect(hasKey("fireworks-ai")).toBe(true);
        expect(await getKey("fireworks-ai")).toBe("fw-test-key-1234567890");
        expect(vault.size).toBe(0);
        expect(describeKeyStatus("fireworks-ai")).toBe("env CLEOCODE_FIREWORKS_AI_API_KEY");
    });

    test("opt-in env key stores only the variable name", async () => {
        process.env.NVIDIA_API_KEY = KEY;
        expect(detectEnvKey(["NGC_API_KEY", "NVIDIA_API_KEY"])).toBe("NVIDIA_API_KEY");
        adoptEnvKey("nvidia", "NVIDIA_API_KEY");
        expect(readFileSync(join(dir, "keys.json"), "utf-8")).not.toContain("abcdefghijklmnop");
        expect(vault.size).toBe(0);
        configureKeyStoreForTests({ dir });
        expect(await getKey("nvidia")).toBe(KEY);
        expect(describeKeyStatus("nvidia")).toBe("env NVIDIA_API_KEY (not checked)");
    });

    test("status shown in /keys", async () => {
        expect(describeKeyStatus("openai")).toBe("not set");
        await setKey("openai", "sk-test-key-12345678wxyz");
        setKeyStatus("openai", "valid");
        expect(describeKeyStatus("openai")).toBe("set ••••wxyz");
        setKeyStatus("openai", "invalid");
        expect(describeKeyStatus("openai")).toBe("set ••••wxyz (rejected)");
    });
});

test("maskKey never shows more than 4 characters", () => {
    expect(maskKey("sk-test-key-12345678wxyz")).toBe("••••wxyz");
    expect(maskKey("short-key")).toBe("••••");
});

describe("key check", () => {
    test.each([
        [200, "valid"],
        [401, "invalid"],
        [403, "invalid"],
        [429, "rate-limited"],
        [402, "no-credits"],
        [500, "unchecked"],
    ])("HTTP %i → %s", (status, expected) => {
        expect(keyStatusFromHttp(status, "X").status).toBe(expected as never);
    });

    test("sends the key with the provider's auth style, refuses redirects", async () => {
        const seen: { url: string; headers: Headers; redirect?: RequestRedirect }[] = [];
        // A real API: 200 with a key, 401 without.
        const fetchImpl = (async (url: string, init: RequestInit) => {
            const headers = new Headers(init.headers);
            seen.push({ url, headers, redirect: init.redirect });
            const authed = headers.has("authorization") || headers.has("x-api-key");
            return new Response("{}", { status: authed ? 200 : 401 });
        }) as unknown as typeof fetch;

        expect((await checkProviderKey(findProvider("openai")!, "sk-test-key-1234567890", fetchImpl)).status).toBe("valid");
        expect(seen[0]).toMatchObject({ url: "https://api.openai.com/v1/models", redirect: "error" });
        expect(seen[0]!.headers.get("authorization")).toBe("Bearer sk-test-key-1234567890");
        expect(seen[1]!.headers.get("authorization")).toBeNull(); // the no-key control

        seen.length = 0;
        await checkProviderKey(findProvider("anthropic")!, "sk-ant-test-1234567890", fetchImpl);
        expect(seen[0]!.headers.get("x-api-key")).toBe("sk-ant-test-1234567890");
    });

    test("endpoint that answers 200 without any key → unchecked, not a false 'valid'", async () => {
        const open = (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
        const result = await checkProviderKey(findProvider("openai")!, "sk-test-key-1234567890", open);
        expect(result.status).toBe("unchecked");
        expect(result.message).toContain("first message");
    });

    test("NVIDIA: authenticated chat request with no messages (no tokens); 403 = bad key", async () => {
        const seen: { url: string; method?: string; body?: string; auth: string | null }[] = [];
        let keyStatus = 400; // NVIDIA with an accepted key: validation error, nothing generated
        const nvidia = (async (url: string, init: RequestInit) => {
            const auth = new Headers(init.headers).get("authorization");
            seen.push({ url, method: init.method, body: init.body as string, auth });
            return new Response("{}", { status: auth ? keyStatus : 401 });
        }) as unknown as typeof fetch;

        expect((await checkProviderKey(findProvider("nvidia")!, KEY, nvidia)).status).toBe("valid");
        expect(seen[0]).toMatchObject({ url: "https://integrate.api.nvidia.com/v1/chat/completions", method: "POST" });
        expect(JSON.parse(seen[0]!.body!)).toMatchObject({ messages: [] });

        keyStatus = 403; // "Authorization failed"
        expect((await checkProviderKey(findProvider("nvidia")!, KEY, nvidia)).status).toBe("invalid");
    });

    test("network failure → unreachable; no key check → unchecked", async () => {
        const failing = (async () => {
            throw new TypeError("fetch failed");
        }) as unknown as typeof fetch;
        expect((await checkProviderKey(findProvider("openai")!, "sk-test-key-1234567890", failing)).status).toBe(
            "unreachable",
        );
        expect((await checkProviderKey(findProvider("amazon-bedrock")!, "ABSKtestkey123456", failing)).status).toBe(
            "unchecked",
        );
    });
});

describe("/keys provider list", () => {
    test("featured first in fixed order, works without a catalog", () => {
        const list = listKeyProviders(undefined);
        expect(list.slice(0, 4).map((p) => p.id)).toEqual(["openai", "anthropic", "google", "nvidia"]);
        expect(list.every((p) => p.curated)).toBe(true);
    });

    test("search by label or id", () => {
        const nvidia = findProvider("nvidia")!;
        expect(matchesProvider(nvidia, "NVID")).toBe(true);
        expect(matchesProvider(nvidia, "openai")).toBe(false);
    });
});

describe("child process env", () => {
    test("strips provider keys, keeps unrelated vars and tooling tokens", () => {
        const env = scrubbedEnv(
            {
                PATH: "/usr/bin",
                OPENAI_API_KEY: "x",
                nvidia_api_key: "x", // case-insensitive on Windows
                CLEOCODE_FOO_API_KEY: "x",
                AWS_SECRET_ACCESS_KEY: "kept-for-aws-cli",
                GITHUB_TOKEN: "kept-for-gh",
            },
            { TERM: "dumb" },
        );
        expect(env).toEqual({
            PATH: "/usr/bin",
            AWS_SECRET_ACCESS_KEY: "kept-for-aws-cli",
            GITHUB_TOKEN: "kept-for-gh",
            TERM: "dumb",
        });
        expect(blockedEnvNames().has("ANTHROPIC_API_KEY")).toBe(true);
    });
});

describe("templated key checks (BYOK 7.3)", () => {
    const azure = findProvider("azure")!;

    function recorder(status: number) {
        const calls: { url: string; headers: Headers }[] = [];
        const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const headers = new Headers(init?.headers);
            calls.push({ url: String(input), headers });
            // Like Azure: the no-key control is refused.
            return new Response("{}", { status: headers.has("api-key") ? status : 401 });
        }) as typeof fetch;
        return { calls, fetchImpl };
    }

    test("Azure: resource name filled into the URL, api-key header", async () => {
        const { calls, fetchImpl } = recorder(200);
        const result = await checkProviderKey(azure, "azure-key-1234567890", fetchImpl, { resourceName: "my-res" });
        expect(result.status).toBe("valid");
        expect(calls[0]!.url).toBe("https://my-res.openai.azure.com/openai/v1/models");
        expect(calls[0]!.headers.get("api-key")).toBe("azure-key-1234567890");
        expect(calls[0]!.headers.get("authorization")).toBeNull();
    });

    test("missing or unsafe template values: no request at all", async () => {
        const { calls, fetchImpl } = recorder(200);
        expect((await checkProviderKey(azure, "k-1234567890", fetchImpl, {})).status).toBe("unchecked");
        expect(
            (await checkProviderKey(azure, "k-1234567890", fetchImpl, { resourceName: "evil.com/x?" })).status,
        ).toBe("unchecked");
        expect(calls).toHaveLength(0);
    });

    test("404 from a derived /models guess: unchecked, confirmed on first message", () => {
        expect(keyStatusFromHttp(404, "Acme")).toMatchObject({
            status: "unchecked",
            message: expect.stringContaining("first message"),
        });
    });
});

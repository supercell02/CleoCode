import { BYOK_MODELS } from "@CleoCode/shared";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
    DEFAULT_CHAT_MODEL_ID,
    PROVIDER_CREDENTIAL_HEADER,
    decodeProviderCredential,
    findProvider,
    indexCatalog,
    normalizeModelsDev,
    resolveByokModel,
} from "@CleoCode/shared";

import { outdatedServerError, prepareChatRequest, setChatExtensionsForTests, type Message } from "../hooks/use-chat";
import { configureKeyStoreForTests, deleteKey, setKey, type SecretsBackend } from "./key-store";
import { lacksTools,
    modelBadges,
    FREE_PROVIDER_KEY,
    ByokError,
    buildModelList,
    billingTag,
    buildProviderList,
    modelsForProvider,
    providerKeyOfModelId,
    checkCustomModelListed,
    isUsableModel,
    loadPreferredModel,
    matchesModelItem,
    parseByokError,
    savePreferredModel,
    setModelConfigFileForTests,
    validateCustomModelId,
} from "./model-selection";

// ---- fixtures ------------------------------------------------------------------
const vault = new Map<string, string>();
const backend: SecretsBackend = {
    get: async ({ name }) => vault.get(name) ?? null,
    set: async ({ name, value }) => void vault.set(name, value),
    delete: async ({ name }) => vault.delete(name),
};
const dir = mkdtempSync(join(tmpdir(), "cleocode-models-"));
const configFile = join(dir, "config.json");

const chat = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    type: "chat",
    name: id.toUpperCase(),
    capabilities: { tools: { supported: true } },
    limit: { context: 131072 },
    cost: { text: { input: { price: 0 }, output: { price: 0 } } },
    api: { "chat-completions": { base_url: "https://integrate.api.nvidia.com/v1", sdk: { aisdk: "@ai-sdk/openai-compatible" } } },
    ...extra,
});
const { catalog: rawCatalog } = normalizeModelsDev({
    nvidia: {
        id: "nvidia",
        name: "Nvidia",
        env: ["NVIDIA_API_KEY"],
        models: {
            kimi: chat("moonshotai/kimi-k3.1-pro"),
            chatOnly: chat("acme/chat-only", { capabilities: { tools: { supported: false } } }),
        },
    },
});
const catalog = indexCatalog(rawCatalog);
const KEY = "nvapi-test-key-1234567890";

beforeEach(() => {
    vault.clear();
    rmSync(join(dir, "keys.json"), { force: true });
    rmSync(configFile, { force: true });
    configureKeyStoreForTests({ backend, dir });
    setModelConfigFileForTests(configFile);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

// ---- tests -----------------------------------------------------------------------
describe("/models list", () => {
    test("without keys: CleoCode models and an add-key entry only", () => {
        const items = buildModelList("BUILD", catalog);
        expect(items.every((item) => item.kind === "platform" || item.kind === "add-key")).toBe(true);
        expect(items.at(-1)).toMatchObject({ kind: "add-key", label: "Use your own provider key… (/keys)" });
    });

    test("with an NVIDIA key: featured first, badges, custom entry; BUILD hides tool-less models", async () => {
        await setKey("nvidia", KEY);
        const build = buildModelList("BUILD", catalog).filter((item) => item.kind !== "platform");
        const ids = build.map((item) => item.id);
        expect(ids).toContain("nvidia:moonshotai/kimi-k3.1-pro");
        expect(ids).not.toContain("nvidia:acme/chat-only");
        // Curated Tier B (no tools) also hidden in BUILD.
        expect(ids).not.toContain("nvidia:nvidia/nemotron-3-ultra-550b-a55b");
        expect(ids).toContain("custom:nvidia");

        const kimi = build.find((item) => item.id === "nvidia:moonshotai/kimi-k3.1-pro")!;
        expect(kimi.group).toBe("Your key · NVIDIA");
        expect(kimi.badges).toEqual(["tools", "reasoning", "1M", "free"]);

        const plan = buildModelList("PLAN", catalog).map((item) => item.id);
        expect(plan).toContain("nvidia:acme/chat-only");
        expect(plan).toContain("nvidia:nvidia/nemotron-3-ultra-550b-a55b");
    });

    test("search matches label, id and provider", async () => {
        await setKey("nvidia", KEY);
        const kimi = buildModelList("PLAN", catalog).find((item) => item.id.includes("kimi"))!;
        expect(matchesModelItem(kimi, "kimi")).toBe(true);
        expect(matchesModelItem(kimi, "nvidia")).toBe(true);
        expect(matchesModelItem(kimi, "claude")).toBe(false);
    });
});

describe("remembered model (config.json)", () => {
    test("saved next to the user's other settings", () => {
        writeFileSync(configFile, JSON.stringify({ apiUrl: "http://localhost:3000" }));
        savePreferredModel("gpt-5.4");
        expect(JSON.parse(readFileSync(configFile, "utf-8"))).toEqual({ apiUrl: "http://localhost:3000", model: "gpt-5.4" });
        expect(loadPreferredModel(catalog)).toBe("gpt-5.4");
    });

    test("BYOK choice survives while the key exists, falls back when it is removed", async () => {
        await setKey("nvidia", KEY);
        savePreferredModel("nvidia:moonshotai/kimi-k3.1-pro");
        expect(loadPreferredModel(catalog)).toBe("nvidia:moonshotai/kimi-k3.1-pro");
        await deleteKey("nvidia");
        expect(loadPreferredModel(catalog)).toBe(DEFAULT_CHAT_MODEL_ID);
    });

    test("garbage or retired ids fall back to the default", () => {
        writeFileSync(configFile, "{not json");
        expect(loadPreferredModel(catalog)).toBe(DEFAULT_CHAT_MODEL_ID);
        savePreferredModel("some-retired-model");
        expect(isUsableModel("some-retired-model", catalog)).toBe(false);
        expect(loadPreferredModel(catalog)).toBe(DEFAULT_CHAT_MODEL_ID);
    });
});

describe("custom model ids (D4)", () => {
    test("syntax", () => {
        expect(validateCustomModelId("nvidia", "meta/llama-9-400b-instruct")).toBeNull();
        expect(validateCustomModelId("nvidia", "has space")).not.toBeNull();
        expect(validateCustomModelId("nvidia", "../etc")).not.toBeNull();
        expect(validateCustomModelId("nvidia", "")).toBe("Enter a model id.");
    });

    test("checked against the provider's /models list when it has one", async () => {
        const listing = (async () =>
            new Response(JSON.stringify({ data: [{ id: "meta/llama-9-400b-instruct" }] }), { status: 200 })) as unknown as typeof fetch;
        const nvidia = findProvider("nvidia")!;
        expect(await checkCustomModelListed(nvidia, KEY, "meta/llama-9-400b-instruct", listing)).toBeNull();
        expect(await checkCustomModelListed(nvidia, KEY, "meta/not-there", listing)).toContain("does not list");

        const offline = (async () => {
            throw new TypeError("offline");
        }) as unknown as typeof fetch;
        expect(await checkCustomModelListed(nvidia, KEY, "meta/not-there", offline)).toBeNull();
    });
});

describe("/models providers → models", () => {
    test("companies, not 'CleoCode': credit models sit under their maker, then keyed providers", async () => {
        await setKey("nvidia", KEY);
        const models = buildModelList("PLAN", catalog);
        const providers = buildProviderList(models, catalog);
        expect(providers.map((entry) => entry.id)).toEqual(["free", "anthropic", "openai", "xai", "google", "nvidia", "add-key"]);
        expect(providers.map((entry) => entry.label).slice(0, 6)).toEqual(["Free", "Anthropic", "OpenAI", "xAI", "Google Gemini", "NVIDIA"]);
        expect(providers[0]).toMatchObject({ detail: "1 model · no credits needed", creditsCount: 0 });
        expect(providers[2]).toMatchObject({ detail: expect.stringMatching(/models · CleoCode credits$/), hasKey: false });
        expect(providers[3]).toMatchObject({ detail: "1 model · CleoCode credits" });
        expect(providers[4]).toMatchObject({ detail: "2 models · CleoCode credits" });
        expect(providers[5]).toMatchObject({ detail: expect.stringMatching(/models · your key$/), creditsCount: 0 });

        const nvidiaModels = modelsForProvider(models, "nvidia");
        const nvidia = providers[5]!;
        expect(nvidia.kind === "provider" && nvidia.count).toBe(nvidiaModels.filter((m) => m.kind === "byok").length);
        expect(nvidiaModels.at(-1)?.kind).toBe("custom");
        expect(modelsForProvider(models, "openai").every((m) => m.kind === "platform")).toBe(true);
    });

    test("your own OpenAI key joins the OpenAI entry; rows say which bills them", async () => {
        await setKey("openai", "sk-test-key-1234567890abcdef");
        const models = buildModelList("PLAN", catalog);
        const openai = buildProviderList(models, catalog).find((entry) => entry.id === "openai")!;
        expect(openai).toMatchObject({ hasKey: true, detail: expect.stringContaining("CleoCode credits + your key") });
        const rows = modelsForProvider(models, "openai");
        expect(rows.some((m) => m.kind === "platform")).toBe(true);
        expect(rows.some((m) => m.kind === "byok")).toBe(true);
        expect(billingTag(rows.find((m) => m.kind === "platform")!)).toBe("credits");
        expect(billingTag(rows.find((m) => m.kind === "byok")!)).toBe("your key");
    });

    test("BUILD counts only tool-capable models", async () => {
        await setKey("nvidia", KEY);
        const count = (mode: "BUILD" | "PLAN") => {
            const entry = buildProviderList(buildModelList(mode, catalog), catalog).find((e) => e.id === "nvidia");
            return entry?.kind === "provider" ? entry.count : -1;
        };
        expect(count("BUILD")).toBeLessThan(count("PLAN"));
    });

    test("current model → its company", () => {
        expect(providerKeyOfModelId("gpt-5.4")).toBe("openai");
        expect(providerKeyOfModelId("claude-sonnet-4-6")).toBe("anthropic");
        expect(providerKeyOfModelId("nvidia:moonshotai/kimi-k3.1-pro")).toBe("nvidia");
    });
});

describe("BYOK errors", () => {
    test("stream errors and 422s are recognised", () => {
        expect(parseByokError(new Error("[byok_invalid_key] NVIDIA rejected your key. Run /keys to update it."))).toEqual({
            code: "byok_invalid_key",
            message: "NVIDIA rejected your key. Run /keys to update it.",
        });
        expect(parseByokError(new ByokError("byok_credential_missing", "No key"))).toEqual({
            code: "byok_credential_missing",
            message: "No key",
        });
        expect(parseByokError(new Error("Session not found"))).toBeNull();
        expect(parseByokError(undefined)).toBeNull();
    });
});

describe("chat request (credential header)", () => {
    setChatExtensionsForTests({ listSkills: async () => [], mcp: null });
    const userMessage = (model: string): Message => ({
        id: "m1",
        role: "user",
        parts: [{ type: "text", text: "hi" }],
        metadata: { mode: "BUILD", model },
    });

    test("BYOK model: key travels in the credential header, auth header kept", async () => {
        await setKey("nvidia", KEY);
        const request = await prepareChatRequest("s1", [userMessage("nvidia:moonshotai/kimi-k3.1-pro")], {
            Authorization: "Bearer login-token",
        });
        const headers = new Headers(request.headers);
        expect(headers.get("authorization")).toBe("Bearer login-token");
        expect(decodeProviderCredential(headers.get(PROVIDER_CREDENTIAL_HEADER))).toEqual({
            ok: true,
            credential: { provider: "nvidia", apiKey: KEY },
        });
        expect(JSON.stringify(request.body)).not.toContain(KEY);
    });

    test("platform model: no credential header", async () => {
        await setKey("nvidia", KEY);
        const request = await prepareChatRequest("s1", [userMessage("gpt-5.4")], { Authorization: "Bearer t" });
        expect(new Headers(request.headers).has(PROVIDER_CREDENTIAL_HEADER)).toBe(false);
    });

    test("BYOK keys only go over HTTPS (localhost exempt)", async () => {
        await setKey("nvidia", KEY);
        const messages = [userMessage("nvidia:moonshotai/kimi-k3.1-pro")];
        await expect(prepareChatRequest("s1", messages, {}, "http://api.example.com")).rejects.toThrow(/only sent over HTTPS/);
        await expect(prepareChatRequest("s1", messages, {}, "http://localhost:3000")).resolves.toBeDefined();
        await expect(prepareChatRequest("s1", messages, {}, "https://api.example.com")).resolves.toBeDefined();
        // Platform models are unaffected.
        await expect(prepareChatRequest("s1", [userMessage("gpt-5.4")], {}, "http://api.example.com")).resolves.toBeDefined();
    });

    test("BYOK model without a key: clear error pointing at /keys", async () => {
        await expect(prepareChatRequest("s1", [userMessage("nvidia:moonshotai/kimi-k3.1-pro")], {})).rejects.toThrow(
            /Run \/keys/,
        );
    });
});

describe("lacksTools (BUILD warning)", () => {
    test("platform models have tools; custom ids get none (server default) → warn", () => {
        expect(lacksTools("gpt-5.4", undefined)).toBe(false);
        expect(lacksTools("nvidia:someone/brand-new-model", undefined)).toBe(true);
    });

    test("a BYOK model marked without tool calling", () => {
        const tierB = BYOK_MODELS.find((model) => !model.supportsTools);
        expect(tierB).toBeDefined();
        expect(lacksTools(tierB!.id, undefined)).toBe(true);
        const withTools = BYOK_MODELS.find((model) => model.supportsTools)!;
        expect(lacksTools(withTools.id, undefined)).toBe(false);
    });
});

describe("outdated server (pre-BYOK) rejecting provider:model ids", () => {
    const body = (model: string) => JSON.stringify({ id: "s", mode: "PLAN", model, messages: [] });
    const zodMessage = '[{"code":"custom","path":["model"],"message":"Unsupported model"}]';

    test("BYOK id + 400 Unsupported model → explains the server is too old", () => {
        const error = outdatedServerError(400, zodMessage, body("nvidia:moonshotai/kimi-k3.1-pro"), "http://localhost:3000");
        expect(error?.code).toBe("byok_server_outdated");
        expect(error?.message).toContain("http://localhost:3000");
        expect(error?.message).toMatch(/Restart/);
    });

    test("platform ids and other errors are left alone", () => {
        expect(outdatedServerError(400, zodMessage, body("gpt-5.4"), "x")).toBeNull();
        expect(outdatedServerError(422, zodMessage, body("nvidia:m"), "x")).toBeNull();
        expect(outdatedServerError(400, "Bad mode", body("nvidia:m"), "x")).toBeNull();
        expect(outdatedServerError(400, zodMessage, undefined, "x")).toBeNull();
    });
});

describe("free models", () => {
    test("listed under Free with a 'free' badge, not under NVIDIA or a company", () => {
        const items = buildModelList("BUILD", undefined);
        const free = modelsForProvider(items, FREE_PROVIDER_KEY);
        expect(free.map((item) => item.id)).toEqual(["nvidia/nemotron-3.5-super-vl-120b-a12b"]);
        expect(free[0]).toMatchObject({ label: "NVIDIA: Nemotron 3.5 Super VL", badges: ["tools", "free"] });
        expect(providerKeyOfModelId("nvidia/nemotron-3.5-super-vl-120b-a12b")).toBe(FREE_PROVIDER_KEY);
        expect(modelsForProvider(items, "nvidia").some((item) => item.id === free[0]!.id)).toBe(false);
    });
});

describe("chat-only models are labelled", () => {
    test("tool-less models get a 'chat only' badge instead of 'tools'", () => {
        const omni = resolveByokModel("nvidia:nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", undefined)!;
        expect(modelBadges(omni, undefined)[0]).toBe("chat only");
        const kimi = resolveByokModel("nvidia:moonshotai/kimi-k3.1-pro", undefined)!;
        expect(modelBadges(kimi, undefined)[0]).toBe("tools");
    });
});

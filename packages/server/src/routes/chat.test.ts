import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Hono } from "hono";

import { PROVIDER_CREDENTIAL_HEADER, encodeProviderCredential } from "@CleoCode/shared";

// --- mocks (before importing the route) -----------------------------------
const ingestAiUsage = mock(async () => {});
const getAvailableCreditsBalance = mock(async () => 0); // platform users would be out of credits
const sessionUpdate = mock(async () => ({}));

mock.module("@CleoCode/database/client", () => ({
    db: {
        session: {
            findUnique: mock(async () => ({ id: "s1", userId: "u1", messages: [] })),
            update: sessionUpdate,
        },
    },
}));
mock.module("../lib/polar", () => ({ ingestAiUsage, getAvailableCreditsBalance }));

const { default: chat } = await import("./chat");
const { byokChatLimiter, freeChatLimiter } = await import("../lib/rate-limit");

const app = new Hono<{ Variables: { userId: string } }>()
    .use(async (c, next) => {
        c.set("userId", "u1");
        await next();
    })
    .route("/chat", chat);

// --- fake provider ---------------------------------------------------------
const USER_KEY = "nvapi-user-key-1234567890";
const providerRequests: { url: string; authorization: string | null }[] = [];
const realFetch = globalThis.fetch;
let providerStatus = 200;

function sse(chunks: unknown[]): string {
    return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (!request.url.startsWith("https://integrate.api.nvidia.com/")) return realFetch(input, init);
    providerRequests.push({ url: request.url, authorization: request.headers.get("authorization") });
    if (providerStatus !== 200) {
        return new Response(JSON.stringify({ error: { message: `bad key ${USER_KEY}` } }), {
            status: providerStatus,
            headers: { "Content-Type": "application/json" },
        });
    }
    const base = { id: "c1", object: "chat.completion.chunk", created: 0, model: "m" };
    return new Response(
        sse([
            { ...base, choices: [{ index: 0, delta: { role: "assistant", content: "hello" }, finish_reason: null }] },
            {
                ...base,
                choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
            },
        ]),
        { headers: { "Content-Type": "text/event-stream" } },
    );
}) as typeof fetch;

// BYOK 6.2 (dynamic half): record everything written to the console.
const consoleOutput: string[] = [];
const realConsole = { ...console };
for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    console[level] = (...args: unknown[]) => {
        consoleOutput.push(args.map((arg) => (typeof arg === "string" ? arg : Bun.inspect(arg))).join(" "));
    };
}

afterAll(() => {
    delete process.env.CLEOCODE_FREE_NVIDIA_API_KEY;
    globalThis.fetch = realFetch;
    Object.assign(console, realConsole);
});

beforeEach(() => {
    ingestAiUsage.mockClear();
    getAvailableCreditsBalance.mockClear();
    sessionUpdate.mockClear();
    providerRequests.length = 0;
    providerStatus = 200;
    byokChatLimiter.reset();
    freeChatLimiter.reset();
    process.env.CLEOCODE_FREE_NVIDIA_API_KEY = SERVER_KEY;
});

const SERVER_KEY = "nvapi-server-key-0987654321";

const MODEL = "nvidia:moonshotai/kimi-k3.1-pro";

function post(model: string, credential?: string) {
    return app.request("/chat", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(credential ? { [PROVIDER_CREDENTIAL_HEADER]: credential } : {}),
        },
        body: JSON.stringify({
            id: "s1",
            mode: "PLAN",
            model,
            messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] }],
        }),
    });
}

const credential = encodeProviderCredential({ provider: "nvidia", apiKey: USER_KEY });

describe("POST /chat with a BYOK model", () => {
    test("streams with the user's key, skips credits and billing, marks billing: byok", async () => {
        const response = await post(MODEL, credential);
        expect(response.status).toBe(200);
        const body = await response.text();
        // Let onFinish (session save) run.
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(body).toContain("hello");
        expect(body).toContain('"billing":"byok"');
        expect(providerRequests[0]).toEqual({
            url: "https://integrate.api.nvidia.com/v1/chat/completions",
            authorization: `Bearer ${USER_KEY}`,
        });
        expect(getAvailableCreditsBalance).not.toHaveBeenCalled();
        expect(ingestAiUsage).not.toHaveBeenCalled();
        expect(sessionUpdate).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(sessionUpdate.mock.calls)).not.toContain(USER_KEY);
    });

    test("missing credential → 422 byok_credential_missing (never 401/402)", async () => {
        const response = await post(MODEL);
        expect(response.status).toBe(422);
        expect(await response.json()).toMatchObject({ code: "byok_credential_missing" });
        expect(providerRequests).toHaveLength(0);
    });

    test("credential for another provider → 422 byok_credential_mismatch", async () => {
        const other = encodeProviderCredential({ provider: "openai", apiKey: "sk-user-key-1234567890" });
        const response = await post(MODEL, other);
        expect(response.status).toBe(422);
        expect(await response.json()).toMatchObject({ code: "byok_credential_mismatch" });
    });

    test("provider 401 → coded stream error, key redacted, user stays logged in", async () => {
        providerStatus = 401;
        const response = await post(MODEL, credential);
        expect(response.status).toBe(200); // the stream had started; the error travels inside it
        const body = await response.text();
        expect(body).toContain("[byok_invalid_key]");
        expect(body).not.toContain(USER_KEY);
    });

    test("per-user limit → 429 byok_rate_limited with Retry-After; platform models unaffected", async () => {
        // Use up this user's allowance (30 a minute by default).
        while (byokChatLimiter.check("u1").ok) {}
        const response = await post(MODEL, credential);
        expect(response.status).toBe(429);
        expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
        expect(await response.json()).toMatchObject({ code: "byok_rate_limited" });
        expect(providerRequests).toHaveLength(0);

        // Platform models skip the BYOK limiter (402 here: no credits, no provider call).
        expect((await post("gpt-5.4")).status).toBe(402);
    });

    test("unknown BYOK model → 400 from validation", async () => {
        const response = await post("nobody:model", credential);
        expect(response.status).toBe(400);
    });
});

test("no request above wrote the user's key to the console or the database", () => {
    expect(consoleOutput.length).toBeGreaterThan(0); // the 401 case logs a warning
    expect(consoleOutput.join("\n")).not.toContain(USER_KEY);
    expect(JSON.stringify(sessionUpdate.mock.calls)).not.toContain(USER_KEY);
});

describe("POST /chat with a platform model", () => {
    test("still checks credits (402 when empty)", async () => {
        const response = await post("gpt-5.4");
        expect(response.status).toBe(402);
        expect(getAvailableCreditsBalance).toHaveBeenCalledTimes(1);
    });
});

describe("POST /chat with a free model", () => {
    const FREE = "nvidia/nemotron-3.5-super-vl-120b-a12b";

    test("streams with the server's NVIDIA key; no credits needed or charged", async () => {
        const response = await post(FREE);
        expect(response.status).toBe(200);
        expect(await response.text()).toContain("hello");
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(providerRequests[0]).toEqual({
            url: "https://integrate.api.nvidia.com/v1/chat/completions",
            authorization: `Bearer ${SERVER_KEY}`,
        });
        expect(getAvailableCreditsBalance).not.toHaveBeenCalled();
        expect(ingestAiUsage).not.toHaveBeenCalled();
        expect(sessionUpdate).toHaveBeenCalledTimes(1);
    });

    test("server without CLEOCODE_FREE_NVIDIA_API_KEY → 503 free_unavailable, no provider call", async () => {
        delete process.env.CLEOCODE_FREE_NVIDIA_API_KEY;
        const response = await post(FREE);
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ code: "free_unavailable" });
        expect(providerRequests).toHaveLength(0);
    });

    test("per-user limit → 429 free_rate_limited with Retry-After", async () => {
        for (let i = 0; i < 20; i++) freeChatLimiter.check("u1");
        const response = await post(FREE);
        expect(response.status).toBe(429);
        expect(response.headers.get("Retry-After")).toBeTruthy();
        expect(await response.json()).toMatchObject({ code: "free_rate_limited" });
    });
});

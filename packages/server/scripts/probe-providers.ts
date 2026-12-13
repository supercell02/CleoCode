#!/usr/bin/env bun
/**
 * Live BYOK provider probe (Phase 7.2). Dev only; uses YOUR keys and a few
 * tokens per provider.
 *
 *   OPENROUTER_API_KEY=... TOGETHER_API_KEY=... bun run --cwd packages/server probe:providers [provider[:model] ...]
 *
 * For each provider with a key in the environment (the provider's own env
 * var, or CLEOCODE_<ID>_API_KEY), it picks a featured model (or the first
 * tool-capable catalog model), sends one streaming request with one tool
 * through the same factory as `POST /chat`, and records:
 *   - ok / the mapped `byok_*` error code
 *   - whether the model called the tool
 *   - whether usage came back (cost needs it)
 * Extra fields come from AZURE_RESOURCE_NAME and AWS_REGION.
 *
 * Prints a table and suggestions only; never edits files and never prints a
 * key. Record failures as overlay overrides in shared/src/byok-models.ts.
 */
import { stepCountIs, streamText, tool } from "ai";
import { z } from "zod";

import { FEATURED_MODEL_IDS, getCleoCodeKeyEnvVar, listProviderModels, resolveProvider } from "@CleoCode/shared";

import { resolveByokChatModel } from "../src/lib/byok";
import { mapByokProviderError, redactSecrets } from "../src/lib/byok-errors";
import { getCatalogIndex } from "../src/lib/catalog";

/** The ~15 popular providers from the plan, plus the curated tier-1 set. */
const DEFAULT_PROVIDERS = [
    "openai", "anthropic", "google", "nvidia", "xai", "mistral", "groq", "deepseek",
    "openrouter", "vercel", "togetherai", "fireworks-ai", "deepinfra", "cerebras", "moonshotai",
    "alibaba", "cohere", "perplexity-agent", "huggingface", "zai", "minimax", "novita-ai", "siliconflow",
    "azure", "amazon-bedrock", "google-vertex",
];

const catalog = getCatalogIndex();
const args = process.argv.slice(2);
const targets = (args.length > 0 ? args : DEFAULT_PROVIDERS).map((arg) => {
    const colon = arg.indexOf(":");
    return colon === -1 ? { provider: arg } : { provider: arg.slice(0, colon), model: arg.slice(colon + 1) };
});

function findKey(providerId: string): string | undefined {
    const definition = resolveProvider(providerId, catalog);
    for (const name of [getCleoCodeKeyEnvVar(providerId), ...(definition?.envVars ?? [])]) {
        const value = process.env[name]?.trim();
        if (value) return value;
    }
    return undefined;
}

/** Well-known open models, preferred on proxies so results compare across providers. */
const PREFERRED = ["gpt-oss-120b", "qwen3", "llama-4", "deepseek-v4", "kimi-k3", "glm-5", "llama", "qwen", "deepseek"];

function pickModel(providerId: string): string | undefined {
    const featured = FEATURED_MODEL_IDS.find((id) => id.startsWith(`${providerId}:`));
    if (featured) return featured;
    const models = listProviderModels(providerId, catalog).filter((model) => model.supportsTools);
    for (const hint of PREFERRED) {
        const match = models.find((model) => model.modelId.toLowerCase().includes(hint));
        if (match) return match.id;
    }
    return models[0]?.id;
}

type Row = { provider: string; model: string; result: string; tool: string; usage: string; ms: number };
const rows: Row[] = [];
const skipped: string[] = [];

for (const target of targets) {
    const apiKey = findKey(target.provider);
    if (!apiKey) {
        skipped.push(target.provider);
        continue;
    }
    const model = target.model ? `${target.provider}:${target.model}` : pickModel(target.provider);
    if (!model) {
        rows.push({ provider: target.provider, model: "-", result: "no tool-capable model", tool: "-", usage: "-", ms: 0 });
        continue;
    }

    const label = resolveProvider(target.provider, catalog)?.label ?? target.provider;
    const started = Date.now();
    let toolCalled = false;
    let usage = "no";
    let result = "ok";
    try {
        const resolved = resolveByokChatModel(model, {
            provider: target.provider,
            apiKey,
            ...(process.env.AZURE_RESOURCE_NAME ? { resourceName: process.env.AZURE_RESOURCE_NAME } : {}),
            ...(process.env.AWS_REGION ? { region: process.env.AWS_REGION } : {}),
        });
        let streamError: unknown;
        const stream = streamText({
            model: resolved.model,
            providerOptions: resolved.providerOptions,
            maxRetries: 0,
            maxOutputTokens: 256,
            stopWhen: stepCountIs(1),
            prompt: "What is the weather in Paris? Use the get_weather tool.",
            ...(resolved.supportsTools
                ? {
                      tools: {
                          get_weather: tool({
                              description: "Get the current weather for a city.",
                              inputSchema: z.object({ city: z.string() }),
                              execute: async () => ({ tempC: 18 }),
                          }),
                      },
                  }
                : {}),
            onError: ({ error }) => {
                streamError = error;
            },
        });
        for await (const part of stream.fullStream) {
            if (part.type === "tool-call") toolCalled = true;
        }
        if (streamError) throw streamError;
        const total = await stream.totalUsage;
        usage = total.inputTokens != null && total.outputTokens != null ? `${total.inputTokens}/${total.outputTokens}` : "no";
        if (!resolved.supportsTools) result = "ok (no tools)";
    } catch (error) {
        const mapped = mapByokProviderError(error, label, [apiKey]);
        result = `${mapped.code}: ${redactSecrets(mapped.message, [apiKey]).slice(0, 70)}`;
    }
    rows.push({
        provider: target.provider,
        model: model.slice(target.provider.length + 1),
        result,
        tool: toolCalled ? "yes" : "no",
        usage,
        ms: Date.now() - started,
    });
}

console.log(["provider".padEnd(16), "model".padEnd(36), "tool", "usage".padEnd(9), "ms".padStart(6), " result"].join(" "));
for (const row of rows) {
    console.log(
        [row.provider.padEnd(16), row.model.slice(0, 36).padEnd(36), row.tool.padEnd(4), row.usage.padEnd(9), String(row.ms).padStart(6), " " + row.result].join(" "),
    );
}
if (skipped.length > 0) console.log(`\nNo key in the environment (skipped): ${skipped.join(", ")}`);

const noTool = rows.filter((row) => row.result === "ok" && row.tool === "no");
// Key/account problems say nothing about the model; don't suggest overlay changes for them.
const ACCOUNT_CODES = ["byok_invalid_key", "byok_quota", "byok_rate_limited", "byok_provider_unreachable"];
const failed = rows.filter(
    (row) => !row.result.startsWith("ok") && row.model !== "-" && !ACCOUNT_CODES.some((code) => row.result.startsWith(code)),
);
if (noTool.length + failed.length > 0) {
    console.log("\nSuggested overlay changes (shared/src/byok-models.ts):");
    for (const row of noTool) console.log(`  ${row.provider}:${row.model}: answered without calling the tool → supportsTools: false?`);
    for (const row of failed) console.log(`  ${row.provider}:${row.model}: ${row.result.split(":")[0]} → check the id / package, or hide it`);
}
process.exit(rows.length === 0 ? 1 : 0);

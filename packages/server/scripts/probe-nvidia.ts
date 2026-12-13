#!/usr/bin/env bun
/**
 * NVIDIA model probe (BYOK Phase 4.6). Dev only; uses YOUR key and a few
 * tokens per model.
 *
 *   NVIDIA_API_KEY=nvapi-... bun run --cwd packages/server probe:nvidia [model-id ...]
 *
 * For each curated NVIDIA model (or the ids given) it sends one tiny
 * streaming request with one tool and records:
 *   - accepts `tools`            (request not rejected with tools present)
 *   - returns a tool call        (the model actually called the tool)
 *   - accepts `stream_options`   (include_usage)
 *   - answered 202               (NVCF async)
 *
 * It prints a table and the overlay changes it suggests. It never edits
 * files: copy the suggestions into shared/src/byok-models.ts by hand, with
 * today's date in `verifiedAt`. Tier B models are promoted only on a pass.
 * The key is never printed.
 */
import { BYOK_MODELS } from "@CleoCode/shared";

const ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";
const apiKey = process.env.NVIDIA_API_KEY ?? process.env.CLEOCODE_NVIDIA_API_KEY;
if (!apiKey) {
    console.error("Set NVIDIA_API_KEY (or CLEOCODE_NVIDIA_API_KEY) to run the probe.");
    process.exit(1);
}

const ids = process.argv.slice(2).length > 0
    ? process.argv.slice(2)
    : BYOK_MODELS.filter((model) => model.provider === "nvidia").map((model) => model.modelId);

const TOOL = {
    type: "function",
    function: {
        name: "get_weather",
        description: "Get the current weather for a city.",
        parameters: {
            type: "object",
            properties: { city: { type: "string" } },
            required: ["city"],
        },
    },
};

type Attempt = { status: number; text: string };

async function send(model: string, options: { tools: boolean; streamOptions: boolean }): Promise<Attempt> {
    const curated = BYOK_MODELS.find((entry) => entry.provider === "nvidia" && entry.modelId === model);
    const body: Record<string, unknown> = {
        model,
        stream: true,
        max_tokens: 256,
        messages: [{ role: "user", content: "What is the weather in Paris? Use the tool." }],
        ...(curated?.bodyExtras ?? {}),
    };
    if (options.tools) body.tools = [TOOL];
    if (options.streamOptions) body.stream_options = { include_usage: true };

    const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(90_000),
    });
    const text = await response.text();
    return { status: response.status, text: text.split(apiKey!).join("[key]") };
}

type Result = {
    model: string;
    acceptsTools: boolean | null;
    callsTool: boolean | null;
    acceptsStreamOptions: boolean | null;
    answered202: boolean;
    note: string;
};

async function probe(model: string): Promise<Result> {
    const result: Result = { model, acceptsTools: null, callsTool: null, acceptsStreamOptions: null, answered202: false, note: "" };
    try {
        let attempt = await send(model, { tools: true, streamOptions: true });
        result.answered202 ||= attempt.status === 202;

        if (attempt.status >= 400) {
            // Find out which field was rejected.
            const withoutStreamOptions = await send(model, { tools: true, streamOptions: false });
            result.answered202 ||= withoutStreamOptions.status === 202;
            if (withoutStreamOptions.status < 400) {
                result.acceptsStreamOptions = false;
                attempt = withoutStreamOptions;
            } else {
                const withoutTools = await send(model, { tools: false, streamOptions: false });
                result.answered202 ||= withoutTools.status === 202;
                result.acceptsTools = withoutTools.status < 400 ? false : null;
                result.note = `HTTP ${attempt.status}: ${attempt.text.slice(0, 160).replace(/\s+/g, " ")}`;
                return result;
            }
        } else {
            result.acceptsStreamOptions = true;
        }

        result.acceptsTools = true;
        result.callsTool = /"tool_calls"\s*:\s*\[\s*\{/.test(attempt.text);
        if (result.acceptsStreamOptions === null) {
            const check = await send(model, { tools: false, streamOptions: true });
            result.acceptsStreamOptions = check.status < 400;
        }
    } catch (error) {
        result.note = error instanceof Error ? error.message : String(error);
    }
    return result;
}

const results: Result[] = [];
for (const id of ids) {
    process.stdout.write(`probing ${id} … `);
    const result = await probe(id);
    results.push(result);
    console.log(result.note ? `error (${result.note})` : "done");
}

const mark = (value: boolean | null) => (value === null ? "?" : value ? "yes" : "no");
console.log("\nmodel".padEnd(56) + "tools  calls  stream_opts  202");
for (const r of results) {
    console.log(
        r.model.padEnd(55),
        mark(r.acceptsTools).padEnd(6),
        mark(r.callsTool).padEnd(6),
        mark(r.acceptsStreamOptions).padEnd(12),
        r.answered202 ? "yes" : "no",
    );
}

const today = new Date().toISOString().slice(0, 10);
console.log("\nSuggested overlay changes (shared/src/byok-models.ts):");
for (const r of results) {
    const curated = BYOK_MODELS.find((entry) => entry.provider === "nvidia" && entry.modelId === r.model);
    if (!curated) continue;
    const supportsTools = r.acceptsTools === true && r.callsTool === true;
    const changes: string[] = [];
    if (curated.supportsTools !== supportsTools && r.acceptsTools !== null) changes.push(`supportsTools: ${supportsTools}`);
    const streamUsage = r.acceptsStreamOptions ?? curated.streamUsage ?? true;
    if ((curated.streamUsage ?? true) !== streamUsage) changes.push(`streamUsage: ${streamUsage}`);
    if (changes.length > 0) console.log(`  ${r.model}: ${changes.join(", ")}, verifiedAt: "${today}"`);
}

/**
 * Environment for processes the agent starts (bash and grep tools), minus
 * provider keys (BYOK Phase 3.4, overlaps security finding F-01): a command
 * the model runs must not be able to read `OPENAI_API_KEY` and the like.
 *
 * Stripped:
 * - the curated providers' key variables (shared providers.ts `envVars`);
 * - every `CLEOCODE_*_API_KEY`;
 * - catalog provider variables ending in `_API_KEY`.
 * Kept on purpose: other catalog tokens such as `AWS_SECRET_ACCESS_KEY` or
 * `DIGITALOCEAN_ACCESS_TOKEN`, which the user's own tools (aws, doctl…) need.
 */
import { getAllProviderKeyEnvVars } from "@CleoCode/shared";

import { getCatalogIndex } from "./catalog";

const CLEOCODE_KEY_PATTERN = /^CLEOCODE_.+_API_KEY$/;

export function blockedEnvNames(): Set<string> {
    const names = new Set(getAllProviderKeyEnvVars().map((name) => name.toUpperCase()));
    // CleoCode's own server key for free models (dev runs load the root .env).
    names.add("CLEOCODE_FREE_NVIDIA_API_KEY");
    for (const provider of getCatalogIndex()?.catalog.providers ?? []) {
        for (const name of provider.env) {
            if (/_API_KEY$/i.test(name)) names.add(name.toUpperCase());
        }
    }
    return names;
}

export function scrubbedEnv(
    env: NodeJS.ProcessEnv = process.env,
    extra: Record<string, string> = {},
): Record<string, string> {
    const blocked = blockedEnvNames();
    const result: Record<string, string> = {};
    for (const [name, value] of Object.entries(env)) {
        if (value === undefined) continue;
        const upper = name.toUpperCase(); // Windows env names are case-insensitive
        if (blocked.has(upper) || CLEOCODE_KEY_PATTERN.test(upper)) continue;
        result[name] = value;
    }
    return { ...result, ...extra };
}

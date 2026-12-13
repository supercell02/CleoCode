#!/usr/bin/env bun
/**
 * Refreshes the bundled models.dev catalog snapshot (BYOK Phase 1b.1).
 *
 *   bun run catalog:update                 # fetch https://models.dev/experimental/v2.0/api.json
 *   bun run catalog:update ./api.json      # normalize a local copy instead
 *
 * Writes src/catalog/models-snapshot.txt (normalized + trimmed JSON, stored as
 * .txt so it is imported as text and never type-checked; see
 * packages/shared/src/catalog.ts). Refuses to write a suspiciously small
 * catalog so a partial upstream response can't wipe the snapshot.
 */
import path from "node:path";
import { MODELS_DEV_V2_URL, normalizeModelsDev, stringifyCatalog } from "@CleoCode/shared";

const MINIMUM_PROVIDERS = 250;
const REQUIRED_PROVIDERS = ["openai", "anthropic", "google", "nvidia", "xai", "mistral", "groq", "deepseek"];

const source = process.argv[2] ?? MODELS_DEV_V2_URL;

const raw: unknown = source.startsWith("https://")
    ? await fetch(source, { signal: AbortSignal.timeout(60_000) }).then(async (response) => {
          if (!response.ok) throw new Error(`${source} returned ${response.status} ${response.statusText}`);
          return response.json();
      })
    : await Bun.file(source).json();

const { catalog, stats } = normalizeModelsDev(raw, {
    source: source.startsWith("https://") ? source : MODELS_DEV_V2_URL,
});

if (stats.providers < MINIMUM_PROVIDERS) {
    throw new Error(`Only ${stats.providers} usable providers (expected >= ${MINIMUM_PROVIDERS}); not writing.`);
}
const ids = new Set(catalog.providers.map((provider) => provider.id));
const missing = REQUIRED_PROVIDERS.filter((id) => !ids.has(id));
if (missing.length > 0) throw new Error(`Required providers missing: ${missing.join(", ")}`);

const out = path.join(import.meta.dir, "../src/catalog/models-snapshot.txt");
const text = stringifyCatalog(catalog);
await Bun.write(out, text);

console.log(`wrote ${out}`);
console.log(`  ${stats.providers} providers, ${stats.models} chat models, ${(text.length / 1024 / 1024).toFixed(2)} MB`);
console.log(`  skipped: ${JSON.stringify(stats.skipped)}`);

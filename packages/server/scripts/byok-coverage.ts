#!/usr/bin/env bun
/**
 * BYOK coverage report (Phase 7.2, static half). No network, no keys.
 *
 *   bun run --cwd packages/server byok:coverage [--json]
 *
 * Resolves every chat model in the bundled catalog through the same factory
 * the chat route uses (`resolveByokChatModel`), with a placeholder credential
 * that fills every field. A model "resolves" when a provider instance can be
 * built for it; that is necessary, not sufficient (the live half is
 * `probe:providers`, which needs real keys).
 */
import { resolveProvider } from "@CleoCode/shared";

import { getCatalogIndex } from "../src/lib/catalog";
import { ByokRequestError, resolveByokChatModel } from "../src/lib/byok";

const catalog = getCatalogIndex();
const PLACEHOLDER = {
    apiKey: "placeholder-key-000000000000",
    resourceName: "myresource",
    region: "us-east-1",
    project: "my-project-123",
    location: "us-central1",
};

type Row = { provider: string; models: number; ok: number; noTools: number; failures: Record<string, number> };
const rows: Row[] = [];

for (const provider of catalog.catalog.providers) {
    const definition = resolveProvider(provider.id, catalog);
    const fields = new Set<string>((definition?.credentialFields ?? []).map((field) => field.name));
    const credential = Object.fromEntries(
        Object.entries(PLACEHOLDER).filter(([name]) => name === "apiKey" || fields.has(name)),
    );
    const row: Row = { provider: provider.id, models: provider.models.length, ok: 0, noTools: 0, failures: {} };
    for (const model of provider.models) {
        try {
            const resolved = resolveByokChatModel(`${provider.id}:${model.id}`, { provider: provider.id, ...credential } as never, {
                catalog,
            });
            row.ok++;
            if (!resolved.supportsTools) row.noTools++;
        } catch (error) {
            const code = error instanceof ByokRequestError ? error.code : `throw:${(error as Error).message.slice(0, 60)}`;
            row.failures[code] = (row.failures[code] ?? 0) + 1;
        }
    }
    rows.push(row);
}

const totals = rows.reduce(
    (sum, row) => ({ models: sum.models + row.models, ok: sum.ok + row.ok, noTools: sum.noTools + row.noTools }),
    { models: 0, ok: 0, noTools: 0 },
);
const fullyOk = rows.filter((row) => row.ok === row.models).length;
const failing = rows.filter((row) => row.ok < row.models);

if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ totals, providers: rows.length, fullyOk, failing }, null, 2));
} else {
    console.log(`Providers: ${rows.length} (${fullyOk} fully resolvable)`);
    console.log(`Models:    ${totals.ok}/${totals.models} resolvable, ${totals.noTools} without tool calling (Plan mode only)`);
    if (failing.length > 0) {
        console.log("\nProviders with models that do not resolve:");
        for (const row of failing) {
            console.log(`  ${row.provider.padEnd(28)} ${row.ok}/${row.models}  ${JSON.stringify(row.failures)}`);
        }
    }
}

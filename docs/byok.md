# Bring your own key (BYOK)

> Status: in progress on branch `13-bring-your-own-key-providers`. This page
> covers what has shipped so far: the model catalog. Key storage, `/keys`,
> `/models` and provider calls come in later phases.

## Model catalog

CleoCode lists every chat model from the [models.dev](https://models.dev)
catalog that it can call safely. With the current snapshot that is about 310
providers and 8,400 chat models.

### Where the data comes from

| Step | Where | What happens |
| --- | --- | --- |
| Snapshot | `packages/server/src/catalog/models-snapshot.txt` | Normalized models.dev data bundled with the server. Refresh it with `bun run --cwd packages/server catalog:update`. |
| Server refresh | `packages/server/src/lib/catalog.ts` | Loads the snapshot at boot, then re-fetches models.dev every 6 hours. A refresh is rejected, and the last good catalog kept, when it fails, is malformed, has fewer than 250 providers, misses a Tier 1 provider, or loses more than 30% of models at once. Set `CATALOG_REFRESH=off` to disable it. |
| API | `GET /models/catalog` | Login required. Strong ETag (`If-None-Match` → `304`), gzip when accepted. |
| CLI cache | `~/.cleocode/catalog.json` | The CLI revalidates once per launch and after login, and uses the cached copy offline. |

The snapshot is JSON stored as `.txt` so it is imported as text and never
type-checked; a typed 3 MB JSON import slows every `tsc` run by about a minute.

### What gets filtered out

The normalizer (`packages/shared/src/catalog.ts`) checks each model on its own,
so one bad entry never breaks the catalog. It drops:

- non-chat and deprecated models;
- models whose API/package pair is not on the allowlist (`ALLOWED_PACKAGES`):
  the server only ever loads a fixed set of `@ai-sdk/*` packages, never a
  package named by the catalog;
- unsafe base URLs: anything that is not `https`, has credentials, a port,
  a query, an IP literal, `localhost`, or a private suffix (`.local`,
  `.internal`, …);
- templated base URLs (`${…}`) except Azure (`AZURE_RESOURCE_NAME`),
  Amazon Bedrock (`AWS_REGION`) and Google Vertex (project, location,
  endpoint), where every value must match a strict pattern.

Local-only providers listed by models.dev (LM Studio and similar on
`127.0.0.1`) are dropped by these rules.

### CleoCode overlay

The hand-checked data in `packages/shared/src/providers.ts` and
`packages/shared/src/byok-models.ts` sits on top of the catalog and wins where
it says something: verified key checks and key pages, NVIDIA request quirks
and tool support, and DeepSeek peak-hour prices. Curated models are the
"featured" models shown first. A price of 0 in the catalog is shown as
`cost n/a`.

Model ids are `provider:modelId` with models.dev provider ids, for example
`nvidia:moonshotai/kimi-k3.1-pro` or `amazon-bedrock:anthropic.claude-x-v1:0`.

## Credits

Model data from [models.dev](https://models.dev), MIT License,
Copyright (c) 2025 models.dev. The full license ships next to the snapshot in
`packages/server/src/catalog/LICENSE-models.dev`.

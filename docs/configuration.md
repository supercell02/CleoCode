# Configuration

Env is loaded from repo-root `.env`, overridden by `$CLEOCODE_ORIGINAL_CWD/.env` (see `packages/cli/bin/cleocode`).

Copy from `.env.example`:

| Var | Used for |
|---|---|
| `API_URL` | CLI → server base URL override. Unset: `http://localhost:3000` when running from source (`bun run dev:cli`), `PROD_API_URL` (`packages/cli/src/lib/config.ts`) in the bundle from `bun run build:cli`. Precedence: env > `~/.cleocode/config.json` `apiUrl` > that default. Must be `https://` (or `http://localhost`) to use your own provider keys |
| `DATABASE_URL` | Prisma / database client |
| `CATALOG_REFRESH` | Server: `off` disables the 6-hourly models.dev refresh (the bundled snapshot is used) |
| `CLEOCODE_<PROVIDER>_API_KEY` | CLI: read-only fallback for a BYOK key, e.g. `CLEOCODE_NVIDIA_API_KEY` (CI, machines without a keychain). Hidden from agent `bash`/`grep` |
| `BYOK_RATE_LIMIT_PER_MINUTE`, `BYOK_RATE_LIMIT_PER_HOUR` | Server: per-user limit on chats with the user's own keys (default 30 / 1000, per process). See `docs/byok.md` |
| `CLEOCODE_FREE_NVIDIA_API_KEY` | Server: CleoCode's NVIDIA key for the free models (`free: true` in `shared/src/models.ts`). Unset: free models answer 503 `free_unavailable`. Deliberately not `NVIDIA_API_KEY`, which the CLI and `probe:nvidia` treat as a user's own key |
| `FREE_RATE_LIMIT_PER_MINUTE`, `FREE_RATE_LIMIT_PER_HOUR` | Server: per-user limit on free-model chats (default 20 / 300, per process); over it → 429 `free_rate_limited` |
| `ANTHROPIC_API_KEY` | Anthropic models via `@ai-sdk/anthropic` |
| `OPENAI_API_KEY` | OpenAI models via `@ai-sdk/openai` |
| `XAI_API_KEY` | CleoCode's Grok model (`grok-4.7`) via `@ai-sdk/xai` |
| `GOOGLE_GENERATIVE_AI_API_KEY` | CleoCode's Gemini models (`gemini-4-carbon`, `gemini-4-hydrogen`) via `@ai-sdk/google` (key from aistudio.google.com/apikey, paid tier) |
| `CLERK_FRONTEND_API`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_OAUTH_CLIENT_ID`, `CLERK_OAUTH_CLIENT_SECRET` | Clerk auth, server `require-auth` + CLI OAuth |
| `JWT_SECRET` | Token verification, default `jwt-secret` in example — change it |
| `POLAR_ACCESS_TOKEN`, `POLAR_PRODUCT_ID`, `POLAR_SERVER`, `POLAR_CREDITS_METER_ID` | Billing, checkout/portal, `ingestAiUsage` credit metering |

## Files in `~/.cleocode`

| File | Contents |
|---|---|
| `auth.json` | CleoCode login token |
| `config.json` | `apiUrl` override, last chosen `model` (created on first change) |
| `preferences.json` | Theme |
| `keys.json` | BYOK key index: last 4 characters, extra fields (region, resource name), status, env var name. Never the key; keys live in the OS keychain (service `dev.cleocode.cli`) |
| `catalog.json` | Cached model catalog from `GET /models/catalog` |

Server also uses Sentry DSN hardcoded in `packages/server/src/index.ts` — move to env before open-sourcing if you want to avoid leaking it.

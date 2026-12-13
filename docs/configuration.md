# Configuration

Env is loaded from repo-root `.env`, overridden by `$CLEOCODE_ORIGINAL_CWD/.env` (see `packages/cli/bin/cleocode`).

Copy from `.env.example`:

| Var | Used for |
|---|---|
| `API_URL` | CLI → server base URL override. Unset: `http://localhost:3000` when running from source (`bun run dev:cli`), `PROD_API_URL` (`packages/cli/src/lib/config.ts`) in the bundle from `bun run build:cli`. Precedence: env > `~/.cleocode/config.json` `apiUrl` > that default. Must be `https://` (or `http://localhost`) to use your own provider keys |
| `DATABASE_URL` | Prisma / database client |
| `BYOK_RATE_LIMIT_PER_MINUTE`, `BYOK_RATE_LIMIT_PER_HOUR` | Server: per-user limit on chats with the user's own keys (default 30 / 1000, per process). See `docs/byok.md` |
| `ANTHROP_API_KEY` | Anthropic models via `@ai-sdk/anthropic` |
| `OPENAI_API_KEY` | OpenAI models via `@ai-sdk/openai` |
| `CLERK_FRONTEND_API`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_OAUTH_CLIENT_ID`, `CLERK_OAUTH_CLIENT_SECRET` | Clerk auth, server `require-auth` + CLI OAuth |
| `JWT_SECRET` | Token verification, default `jwt-secret` in example — change it |
| `POLAR_ACCESS_TOKEN`, `POLAR_PRODUCT_ID`, `POLAR_SERVER`, `POLAR_CREDITS_METER_ID` | Billing, checkout/portal, `ingestAiUsage` credit metering |

Server also uses Sentry DSN hardcoded in `packages/server/src/index.ts` — move to env before open-sourcing if you want to avoid leaking it.

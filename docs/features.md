# Features

Single source of truth for what CleoCode can do today and what is planned next.

- Current: all items verified against `packages/` code.
- Incoming: summarized from `incoming features/` specs.

## Currently Available

### Terminal-native CLI

- Interactive terminal app built with Bun + OpenTUI + React (`packages/cli/src/index.tsx:1`).
- Memory router with `/`, `/sessions/new`, `/sessions/:id` (`packages/cli/src/index.tsx`).
- Command menu: `/agents`, `/models`, `/keys`, `/sessions`, `/theme`, `/login`, `/logout`, `/upgrade`, `/new`, `/usage`, `/exit` (`packages/cli/src/components/command-menu/commands.tsx:12`).
- Layout components: header, input bar, session shell, status bar, toasts, dialogs, themes (`packages/cli/src/components/header.tsx`, `packages/cli/src/components/input-bar.tsx`, `packages/cli/src/components/session-shell.tsx`, `packages/cli/src/components/status-bar.tsx:6`).

### Model-agnostic chat

- Supported models defined in one place (`packages/shared/src/models.ts:14`):
  - `claude-sonnet-4-6`, `claude-haiku-4-5`, `claude-opus-4-6` (anthropic)
  - `gpt-5.4`, `gpt-5.4-mini`, `gpt-6-luna` (openai)
  - `grok-4.7` (xai)
  - `gemini-4-carbon`, `gemini-4-hydrogen` (google)
  - Free (no credits, `free: true`): `nvidia/nemotron-3.5-super-vl-120b-a12b`, served with the server's `CLEOCODE_FREE_NVIDIA_API_KEY`, rate-limited per user. Listed first in `/models` under "Free".
  - Default: `gpt-5.4` (`packages/shared/src/models.ts:72`).
- Model picker via `/models` dialog (`packages/cli/src/components/command-menu/commands.tsx:24`, `packages/cli/src/components/dialogs/models-dialog.tsx`).
- Server-side resolution to `anthropic()` / `openai()` / `xai()` / `google()` SDKs (`packages/server/src/lib/models.ts:98`).

### Bring your own key (BYOK)

- Use your own key for ~310 providers / ~8,400 chat models from the models.dev catalog (OpenAI, Anthropic, Google, NVIDIA, xAI, Mistral, Groq, DeepSeek, OpenRouter, Vercel, Together, Fireworks, Azure, Bedrock, Vertex express, …). Guide: `docs/byok.md`.
- `/keys`: add/check/delete keys; stored in the OS keychain (`packages/cli/src/lib/key-store.ts`), checked straight with the provider; env vars opt-in.
- `/models`: CleoCode models plus models for each provider you have a key for, featured first, badges, custom model id (`packages/cli/src/components/dialogs/models-dialog.tsx`).
- Server: catalog service + `GET /models/catalog` (`packages/server/src/lib/catalog.ts`), per-request provider factory (`packages/server/src/lib/byok.ts`), no credits charged, per-user rate limit, key never stored or logged.
- Usage split into CleoCode credits vs "billed by your providers"; unknown prices shown as `n/a`.

### PLAN vs BUILD modes

- PLAN: read-only analysis, no file modifications (`packages/server/src/system-prompt.ts:15`).
- BUILD: full implementation with write tools (`packages/server/src/system-prompt.ts:23`).
- Tool gating enforced client-side (`packages/cli/src/lib/local-tools.ts:34`) and via contracts (`packages/shared/src/schemas.ts:82`).
- Mode switch via `/agents` dialog (`packages/cli/src/components/command-menu/commands.tsx:13`).

### Local workspace tools

Executed locally by the CLI when the LLM emits tool calls (`packages/cli/src/hooks/use-chat.tsx:89`):

| Tool | Description | PLAN | BUILD |
|---|---|---|---|
| `readFile` | Read a file under CWD (10k char cap) | Yes | Yes |
| `listDirectory` | List entries, skips dotfiles + `node_modules` | Yes | Yes |
| `glob` | `Bun.Glob` file search, max 200 results | Yes | Yes |
| `grep` | Regex search via system `grep`, max 50 matches | Yes | Yes |
| `writeFile` | Create/overwrite a file | No | Yes |
| `editFile` | Exact unique-string replacement | No | Yes |
| `bash` | Run shell command, 30s default timeout, 20k output cap | No | Yes |

Implementation: `packages/cli/src/lib/local-tools.ts:29`, contracts: `packages/shared/src/schemas.ts:13`.

### Chat display

- Tool calls render as one-line summaries (`→ Read path`, `✱ Grep "x" in dir`, `← Edit path`, `$ command`) only while the reply is in progress; finished replies keep just the answer (`packages/cli/src/lib/tool-display.ts`, `packages/cli/src/components/messages/bot-message.tsx`).
- Thinking text is never shown; a spinner with `Thinking…` appears while the model thinks.
- Answers render inline markdown (bold, italic, inline code, headings, lists, quotes, links) and fenced code blocks in a themed panel with the language label, highlighted for TS/JS/Markdown (`packages/cli/src/components/messages/answer-text.tsx`, `packages/cli/src/lib/inline-markdown.ts`, `packages/cli/src/lib/code-fences.ts`).
- PLAN-mode prompt asks the model to quote relevant code exactly in fenced blocks and never edit (`packages/server/src/system-prompt.ts`).
- Chat-only models (no tool calling) get a `chat only` badge in `/models`, a notice when picked, and a system prompt telling them not to fake tool calls.

### `@file` mentions

- Input-bar autocomplete for `@`: top level, project-wide name search, folder browsing; Tab/Enter completes (`packages/cli/src/lib/mention-candidates.ts`, `packages/cli/src/components/input-bar.tsx`).
- On send, each `@path` attaches the file contents or folder listing to the message so every model sees it; the chat shows `↳ attached <path>`. Secrets-like files, binaries, missing paths and paths outside CWD are refused with a notice; 50k chars per file, 150k per message (`packages/cli/src/lib/file-mentions.ts`).

### Sessions and persistence

- Postgres via Prisma: `Session { id, userId, title, messages Json }` (`packages/database/prisma/schema.prisma:16`).
- Routes: `GET /`, `GET /:id`, `POST /` (`packages/server/src/routes/sessions.ts:34`).
- Browse/resume via `/sessions` dialog (`packages/cli/src/components/dialogs/sessions-dialog.tsx`).
- New conversation via `/new` (`packages/cli/src/components/command-menu/commands.tsx:103`).

### Streaming chat (client/server split)

- CLI talks to Hono server over HTTP (`API_URL`; defaults to `http://localhost:3000` in dev and the production server in the built CLI) (`packages/cli/src/lib/config.ts`, `packages/cli/src/lib/api-client.ts:9`).
- `POST /chat` with `{ id, messages, mode, model }`, validated against `SUPPORTED_CHAT_MODELS` (`packages/server/src/routes/chat.ts:77`).
- Streams via `streamText().toUIMessageStreamResponse()` with metadata `{ mode, model, durationMs, usage }` (`packages/server/src/routes/chat.ts`).
- Finished messages persisted to `db.session` (`packages/server/src/routes/chat.ts`).

### Auth

- Clerk OAuth PKCE browser login (`packages/cli/src/lib/oauth.ts:42`, `packages/server/src/routes/auth.ts:3`).
- `/login` opens browser, `/logout` clears local auth (`packages/cli/src/components/command-menu/commands.tsx:57`).
- Bearer token from `~/.cleocode/auth.json` (0o700/0o600), origin-bound, cleared on 401 (`packages/cli/src/lib/auth.ts:17`, `packages/cli/src/lib/api-client.ts:9`).
- Server enforcement via `require-auth` middleware (`packages/server/src/middleware/require-auth.ts:10`).

### Billing (Polar credits)

- Credits gate: `require-credits-balance` returns 402 if balance <= 0 (`packages/server/src/middleware/require-credits-balance.ts:5`).
- Cost math: `estimateCostUsd()` (`packages/shared/src/usage.ts:10`), `calculateCreditsForUsage()` (`packages/server/src/lib/credits.ts:183`).
- Usage ingest to Polar (`packages/server/src/lib/polar.ts:38`).
- `/upgrade` opens Polar checkout; billing portal reachable from the `/usage` dialog (`packages/cli/src/lib/upgrade.ts`).
- Server routes: `POST /checkout`, `POST /portal`, `GET /success` (`packages/server/src/routes/billing.ts:6`).

### Token usage and cost estimation

- Per-message footer: `Build › gpt-5.4 › 3.2s › 1.2k tok ($0.0034)` (`packages/cli/src/components/messages/bot-message.tsx`, `packages/cli/src/lib/usage-format.ts`).
- Pinned status bar shows running session total `12.4k tok ($0.0420)` once the session has used tokens (hidden in a new session), refreshed after each completed assistant message (`packages/cli/src/hooks/use-chat.tsx`, `packages/cli/src/components/status-bar.tsx`).
- `/usage` dialog: current session totals (in/out split), last 20 sessions with totals, `Open billing portal` (`packages/cli/src/components/dialogs/usage-dialog.tsx`).
- Warnings: toast + red total when a session crosses $0.50; 402 out-of-credits shows an `/upgrade` hint (`packages/cli/src/lib/config.ts`, `packages/cli/src/screens/session.tsx`).
- Server: `getSessionUsage()` aggregation (`packages/server/src/lib/credits.ts`), `usage` on `GET /sessions/:id`, `GET /sessions?withUsage=true&limit=N`.
- Formula, rounding and margin of error: `docs/cost-estimation.md`.

### Configuration

- Env from repo-root `.env`, overridden by launch-dir `.env` (see `packages/cli/bin/cleocode`).
- Keys: `API_URL`, `DATABASE_URL`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `CLERK_*`, `JWT_SECRET`, `POLAR_*` (`docs/configuration.md:7`).
- Full details: `docs/configuration.md`, `docs/setup.md`.

## Incoming / Planned

Sourced from `incoming features/`. Status: planned, not yet implemented.

Cost estimation (`incoming features/cost estimation.md`) has shipped; see "Token usage and cost estimation" above. Follow-up: persisted session total columns if sessions grow past ~100 messages.

### 1. Multiple model access modes (`incoming features/multiple model implementation.md:1`)

- Polar token-based billing redesign: per-token metering, refactor from unit-based accounting, real-time usage display.
- Browser-login access (ChatGPT Plus / Claude Plus): browser session management, proxy/routing layer, feature-flag selection UI, subscription/rate-limit handling.
- Bring Your Own Key (BYOK): shipped, see "Bring your own key (BYOK)" above.
- Cross-cutting: mode selection at setup, isolated provider/strategy classes, unified cost/usage reporting, fallback on expired keys/logins.

### 2. Security + reliability hardening (`incoming features/security-architecture-scan.md:1`)

Priority backlog from the 2026-10-01 scan (15 dep vulns + F-01–F-17 findings):

- LLM `bash` sandbox + human approval, strip secrets from child env (F-01).
- Sentry DSN to env, remove `/debug-sentry` (F-02; `sendDefaultPii:false` + scrubbing shipped with BYOK).
- Signed OAuth `state`, nonce/port validation (F-03).
- `findFirst({id,userId})` ownership fix + IDOR test (F-05).
- Rate-limit, body-limit, zod caps, message history cap, CORS (F-06).
- Credit reservation, bill aborts, ingest retry queue (F-07).
- Deps: `hono@4.13.12`, `@opentui/*@0.5.14`, Prisma refresh, CI `bun audit`.
- HTTPS enforcement, `open()` URL allowlist, generic error messages, `APP_URL` allowlist (F-08–F-11).
- Path `realpath` + deny-list, OS keychain auth store, env/docs typo fixes, DB encryption/retention, lazy Polar client + webhook, OAuth callback hardening (F-04, F-12–F-17).

See also: `README.md:123` (Coming Soon summary), `docs/overview.md:1`, `docs/architecture.md:1`.

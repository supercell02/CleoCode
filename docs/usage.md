# Usage

## Starting

```bash
bun run dev:cli
# or, once linked:
cleocode
```

Routes (`packages/cli/src/index.tsx`):
- `/` → `Home`
- `/sessions/new` → `NewSession`
- `/sessions/:id` → `Session`

## Sessions and chat

- CLI sends `POST /chat` with `{ id, messages, mode, model }`.
- `model` is a CleoCode model from `SUPPORTED_CHAT_MODELS` (`packages/shared/src/models.ts`, billed in credits) or a BYOK model `provider:modelId` (billed by your provider, see `byok.md`). For BYOK the CLI adds your key for that provider in the `x-cleocode-provider-credential` header.
- Server validates, merges with stored `session.messages`, streams back via `streamText().toUIMessageStreamResponse()`.
- Finished messages are persisted to `db.session`. CleoCode models are billed via Polar (`calculateCreditsForUsage` + `ingestAiUsage`); BYOK messages are not (`metadata.billing: "byok"`).

## Models dialog

`/models` has two levels. First the companies: OpenAI and Anthropic for CleoCode's own models (`SUPPORTED_CHAT_MODELS`, default `gpt-5.4`, billed in credits), each provider you have a key for (with a model count), and "Add a provider key". A company with both credit models and your own key lists both, tagged `credits` / `your key`. Pick a provider to see its models (catalog models, featured first); **‹ All providers** goes back. Your current provider and model are pre-selected. Typing on the provider list also searches models across all providers. Badges show `tools`, `reasoning`, context size and price per 1M tokens in/out. **Custom model id…** accepts any `provider:modelId`. In BUILD mode, models without tool calling are hidden. The choice is saved in `~/.cleocode/config.json`.

## Your own keys

`/keys` adds, checks, and deletes provider keys (stored in the OS keychain). Full guide: `byok.md`.

## Token usage and cost

- Each assistant message footer shows its tokens and estimated USD, e.g. `› 1.2k tok ($0.0034)`.
- The status bar at the bottom shows the running session total and updates after each completed message; it turns red above $0.50.
- `/usage` opens a dialog with the current session, your last 20 sessions (select one to open it) and `Open billing portal`. When a session used your own keys it is split into "CleoCode credits" and "Billed by your providers" (per provider).
- Tokens from models without a known price show as `n/a`: `12.4k tok ($0.0420 + n/a)`.
- Details: `cost-estimation.md`.

## Auth / billing in CLI

- HTTP client (`packages/cli/src/lib/api-client.ts`) attaches `Bearer <token>` from local auth store, clears on 401.
- OAuth helpers in `packages/cli/src/lib/oauth.ts`, `auth.ts`.
- Upgrade/checkout opens Polar checkout/portal URLs from `POST /billing/checkout`, `POST /billing/portal`.

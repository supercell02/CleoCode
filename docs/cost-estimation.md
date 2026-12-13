# Cost Estimation

How CleoCode counts tokens and estimates USD cost per message and per session.

## Pricing source

Per-model rates live in one place: `SUPPORTED_CHAT_MODELS` in `packages/shared/src/models.ts`.

Verified against the official pricing pages on 2026-12-13 (standard tier, all match `models.ts`):

| Model | Provider | Input $/M tok | Output $/M tok | Cache read $/M tok | Status |
|---|---|---|---|---|---|
| `claude-sonnet-4-6` | anthropic | 3.00 | 15.00 | 0.30 | Active |
| `claude-haiku-4-5` | anthropic | 1.00 | 5.00 | 0.10 | Active |
| `claude-opus-4-6` | anthropic | 5.00 | 25.00 | 0.50 | Active |
| `gpt-5.4` (default) | openai | 2.50 | 15.00 | 0.25 | Active |
| `gpt-5.4-mini` | openai | 0.75 | 4.50 | 0.075 | Active |
| `gpt-6-luna` | openai | 0.10 | 0.50 | 0.01 | Active (replaced `gpt-5.4-nano`) |
| `grok-4.7` | xai | 2.00 | 6.00 | 0.50 | Active (docs.x.ai/docs/models) |
| `gemini-4-carbon` | google | 4.00 | 20.00 | 0.20 | Active (ai.google.dev pricing, paid tier; output includes thinking) |
| `gemini-4-hydrogen` | google | 1.50 | 7.50 | 0.075 | Active (same source) |

Free models (`free: true`, e.g. `nvidia/nemotron-3.5-super-vl-120b-a12b`) are priced at $0: no credits are checked or charged, and usage shows $0.00.

Not offered as a CleoCode model: `gemini-3.8-flash`, whose list price doubles on 2027-01-01 ($0.75/$3.75 → $1.50/$7.50). Billing at today's price would under-charge from that date.

Retired models (`RETIRED_CHAT_MODELS` in `models.ts`) can't be selected or billed. Saved sessions still reference them, so usage totals keep using their last price:

| Model | Input $/M tok | Output $/M tok | Note |
|---|---|---|---|
| `gpt-5.4-nano` | 0.20 | 1.25 | Removed 2026-12-13; OpenAI shuts it down 2027-04-01 |

Sources:
- Anthropic: https://platform.claude.com/docs/en/about-claude/pricing
- OpenAI: https://developers.openai.com/api/docs/pricing, per-model pages (`/api/docs/models/<id>`), deprecations at https://developers.openai.com/api/docs/deprecations

There is no env override; change the table in `models.ts` to change prices. Re-check the sources when adding or bumping a model.

## Bring-your-own-key model prices

These are used for **display only**. Requests made with your own key are billed by that provider, never in CleoCode credits. The catalog is `BYOK_MODELS` in `packages/shared/src/byok-models.ts` and the lookup is `findChatModelPricing()` in `packages/shared/src/pricing.ts`. Prices are USD per 1M tokens, checked 2026-12-13:

| Provider | Model id | Input | Output | Source |
|---|---|---|---|---|
| OpenAI, Anthropic | same ids as the platform table above | same | same | see above |
| Google | `gemini-4-carbon` | 4.00 | 20.00 | https://aistudio.google.com/docs/pricing |
| Google | `gemini-4-neon` | 3.00 | 15.00 | same |
| Google | `gemini-4-hydrogen` | 1.50 | 7.50 | same |
| Google | `gemini-3.8-flash` | 0.75 | 3.75 | same (rises to 1.50 / 7.50 on 2027-01-01) |
| Google | `gemini-3.5-flash-lite` | 0.30 | 2.50 | same |
| xAI | `grok-4.7` | 2.00 | 6.00 | https://docs.grok.com/developers/models |
| Mistral | `mistral-large-latest` (Large 4) | 0.70 | 2.10 | https://docs.mistral.ai/inference/pricing |
| Mistral | `mistral-small-latest` (Small 4) | 0.15 | 0.60 | same |
| Groq | `openai/gpt-oss-120b` | 0.33 | 0.71 | https://console.groq.com/docs/models |
| Groq | `openai/gpt-oss-20b` | 0.17 | 0.36 | same |
| DeepSeek | `deepseek-flash` | 0.30 | 1.20 | https://api-docs.deepseek.com/quick_start/pricing (peak; off-peak is half) |
| DeepSeek | `deepseek-v4-pro` | 1.32 | 3.96 | same |

Some models show `cost n/a` but still count tokens:
- **NVIDIA:** the hosted API runs on trial credits and has no per-token price.
- **Custom model ids.**
- **Any model that isn't in the catalog.**

## Credits vs your own keys

Totals are split by who bills them (`summarizeUsage` in `packages/shared/src/usage-summary.ts`, used by both the server and the CLI):

- **CleoCode credits**: platform models. Only these turn into credits.
- **Billed by your providers**: models used with your own key (`provider:model`). The dollar figure is an estimate from the catalog price; your provider bills you directly.
- **Unpriced tokens**: models with no known price (custom model ids, NVIDIA trial credits). The tokens are counted; the cost shows as `n/a`, for example `12.4k tok ($0.0420 + n/a)` or `500 tok (cost n/a)`.

`/usage` shows the split, with a line per provider, whenever a session used your own keys. Messages saved before this change have no `billing` field; it is inferred from the model id (a `provider:` prefix means your key).

## Formula

`estimateCostUsd()` (`packages/shared/src/usage.ts`, shared by CLI and server):

```
costUsd = (inputTokens * inputRate + outputTokens * outputRate) / 1_000_000
credits = costUsd <= 0 ? 0 : max(1, ceil(costUsd / 0.01))      // USD_PER_CREDIT = 0.01
```

Example, `gpt-5.4`, 10,000 input + 2,000 output tokens:

```
input  = 10,000 * 2.50 / 1M = $0.0250
output =  2,000 * 15.0 / 1M = $0.0300
total  = $0.0550  → 6 credits
```

## Counting rules

Token counts come from the AI SDK `LanguageModelUsage` (`event.totalUsage` / finish chunk `totalUsage`) in `packages/server/src/routes/chat.ts`.

- `inputTokens` is used as reported. It already includes cached input (`inputTokenDetails.cacheReadTokens` / `cacheWriteTokens`); cached tokens are priced at the normal input rate.
- `outputTokens` is used as reported. It already includes reasoning/thinking tokens (`outputTokenDetails.reasoningTokens`), which are not added again.
- `totalTokens` = `inputTokens + outputTokens`; the provider's `totalTokens` is ignored.
- Billing (`calculateCreditsForUsage`, `packages/server/src/lib/credits.ts`) throws if input or output counts are missing, so Polar ingest stays strict.
- Aggregation (`getSessionUsage`) never throws: messages without usage (aborted streams, history from before the feature) or with an unknown model count as 0.
- Each message is priced with its own `metadata.model`, so switching models mid-session via `/models` is handled.

## Rounding

- Per message: `costUsd` rounded to 6 decimals (`perMessage[]` on `GET /sessions/:id`).
- Session: raw per-message costs summed, then rounded to 4 decimals; `credits` derived from that total.
- UI shows USD with 4 decimals and tokens as `999`, `1.2k`, `2.50M`.

Polar is billed per message (each message rounds up to at least 1 credit), so `sum(per-message credits)` can be higher than the session-level `credits` shown by the API.

## Where it shows up

| Surface | What | Source |
|---|---|---|
| Message footer | `Build › gpt-5.4 › 3.2s › 1.2k tok ($0.0034)` | `metadata.usage` + `getMessageUsage()` (`packages/cli/src/lib/usage-format.ts`) |
| Status bar (pinned bottom) | Running session total `12.4k tok ($0.0420)`, hidden until the session has used tokens; refreshes once per completed assistant message | `sessionUsage` in `packages/cli/src/hooks/use-chat.tsx` |
| `/usage` dialog | Current session (in/out split), last 20 sessions with totals, `Open billing portal` | `GET /sessions?withUsage=true&limit=20` |
| `GET /sessions/:id` | `usage: { inputTokens, outputTokens, totalTokens, costUsd, credits, perMessage[] }` | `getSessionUsage()` |
| `GET /sessions?withUsage=true` | Per-session totals (no `perMessage`), default 20 rows, max `limit=100` | `getSessionUsage()` |

## Warnings

Thresholds live in `packages/cli/src/lib/config.ts`:

- `SESSION_COST_WARNING_USD = 0.5`: one toast when the running session total crosses it during a visit, and the status bar total turns red while above it. Reopening a session that is already above it does not toast.
- `USAGE_HISTORY_LIMIT = 20`: sessions listed in `/usage`.
- Out of credits: `POST /chat` returns 402 from `require-credits-balance`; the CLI shows a toast and an inline error that point to `/upgrade`.

## Margin of error

These are estimates, not invoices.

- Prices are standard-tier list prices from `models.ts`. Batch, fast/priority tiers and regional (data residency, +10%) pricing are not modelled.
- Caching is priced at the plain input rate:
  - Cache reads are 0.1x input on both providers, so read-heavy sessions are over-estimated.
  - Anthropic cache writes are 1.25x (5 min) or 2x (1 h) input, so write-heavy Anthropic turns are under-estimated.
- `gpt-5.4` and `gpt-6-luna` prompts over 272K input tokens are billed at 2x input and 1.5x output for the whole request; the estimate uses the base rate, so very long-context turns are under-estimated.
- Counts are whatever the provider reports; tokenizers differ between providers, so the same text costs a different number of tokens on each.
- Aborted streams report no usage and show as 0, but the provider may still have charged for tokens it generated.
- Polar credits round up per message, so billed credits can be above the USD estimate by up to $0.01 per message.

## Storage

Totals are computed when read from the `Session.messages` JSON; there are no total columns. If sessions grow large (>100 messages), the follow-up is to add `totalInputTokens`, `totalOutputTokens`, `totalCostUsd` and `totalCredits` columns and update them in `chat.ts` `onFinish`.

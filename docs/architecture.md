# Architecture

```
CleoCode/
├── packages/
│   ├── cli/src/
│   │   ├── index.tsx            # OpenTUI renderer + memory router
│   │   ├── screens/             # home, new-session, session
│   │   ├── components/          # input-bar, header, status-bar, dialogs, command-menu, messages
│   │   ├── providers/           # theme, dialog, toast, keyboard-layer, prompt-config
│   │   ├── hooks/use-chat.tsx
│   │   ├── lib/api-client.ts    # hono/client + Bearer auth
│   │   └── bin/cleocode         # linked binary, dotenv loading, runs dist/index.js
│   ├── server/src/
│   │   ├── index.ts             # Hono app, Sentry, /auth /billing /sessions /chat
│   │   ├── routes/chat.ts       # validate, streamText, persist, Polar ingest
│   │   ├── routes/sessions.ts
│   │   ├── routes/auth.ts
│   │   ├── routes/billing.ts    # checkout + portal + success
│   │   ├── middleware/require-auth.ts
│   │   ├── middleware/require-credits-balance.ts
│   │   ├── lib/models.ts        # resolveChatModel() -> anthropic()/openai()
│   │   ├── lib/credits.ts       # calculateCreditsForUsage()
│   │   ├── lib/polar.ts         # createCheckoutUrl, ingestAiUsage
│   │   └── system-prompt.ts
│   ├── shared/src/
│   │   ├── models.ts            # SUPPORTED_CHAT_MODELS + pricing + DEFAULT_CHAT_MODEL_ID
│   │   ├── schemas.ts
│   │   └── index.ts
│   └── database/src/
│       ├── client.ts
│       └── index.ts             # Prisma Session model with messages JSON
├── docs/
└── README.md
```

## Request flow

1. CLI `use-chat` → `prepareChatRequest` → `POST /chat { id, messages, mode, model }`. For a BYOK model (`provider:modelId`) it reads that provider's key from the OS keychain and adds `x-cleocode-provider-credential: base64(JSON {provider, apiKey, region?, resourceName?})`, only over HTTPS (localhost exempt).
2. `requireAuth` → zod validator (model is a CleoCode model or a known/custom BYOK id). Then:
   - CleoCode model: `checkCreditsBalance` (402 when empty).
   - BYOK model: per-user rate limit (429 `byok_rate_limited`), decode + validate the credential (422 `byok_*`; never 401/402).
3. Resolve the model:
   - CleoCode: `resolveChatModel(model)` picks `anthropic()`, `openai()`, `xai()` or `google()` + providerOptions with the server's keys.
   - BYOK: `resolveByokChatModel` (`lib/byok.ts`) builds a per-request provider from the catalog entry (package allowlist, validated base URL, templated fields), always with the user's explicit key, `redirect: "error"`. Tools are omitted when the model lacks tool calling.
4. `streamText({ model, system: buildSystemPrompt({mode}), messages, tools: getToolContracts(mode) })`
5. Stream response with metadata `{ mode, model, durationMs, usage }` (`usage: LanguageModelUsage` from `onFinish totalUsage`)
6. On finish: update `session.messages` (never the key). CleoCode models only: `calculateCreditsForUsage()` → `{ credits, costUsd, inputTokens, outputTokens }`, `ingestAiUsage()` to Polar. Session totals via `getSessionUsage(messages)` on `GET /sessions/:id` (+ `?withUsage=true` for list); see `docs/cost-estimation.md`.

7. Errors: BYOK provider errors are mapped to `[byok_code] message` with the key redacted (`lib/byok-errors.ts`); Sentry runs with `sendDefaultPii: false` and a scrubber on every event, span, log and breadcrumb (`lib/sentry-scrub.ts`).

## BYOK layer

- `packages/shared/src/catalog.ts`: models.dev normalizer + URL/package safety rules; `providers.ts` / `byok-models.ts`: curated overlay; `usage-summary.ts`: credits vs BYOK totals.
- `packages/server/src/lib/catalog.ts`: snapshot + 6-hourly refresh, `GET /models/catalog`.
- `packages/server/src/lib/byok.ts`: per-request provider factory; `rate-limit.ts`: BYOK limiter.
- `packages/cli/src/lib/key-store.ts` (`Bun.secrets` + `keys.json` index), `key-check.ts`, `catalog.ts` (cache), `model-selection.ts`; dialogs `/keys`, `/models`.
- Guide: `docs/byok.md`.

## Model-agnostic layer

- `packages/shared` owns IDs + pricing, no SDK imports.
- `packages/server/src/lib/models.ts` owns SDK resolution. Add a provider by extending `SupportedProvider`, `SUPPORTED_CHAT_MODELS`, and a `resolveXModel()` branch.

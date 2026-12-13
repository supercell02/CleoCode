# Bring your own key (BYOK)

Use your own API key for OpenAI, Anthropic, Google, NVIDIA or any of about 310 providers in the [models.dev](https://models.dev) catalog. With your own key:

- your provider bills you directly;
- CleoCode credits are not used;
- your key stays on your computer.

You still sign in to CleoCode (`/login`), because sessions and history live on the CleoCode server.

## Quick start

1. **Add a key.** Run `/keys`, pick a provider (type to search), choose **Set key** and paste the key. The input is hidden.
   - CleoCode first checks the key with the provider: one free request, sent straight from your computer.
   - Then it saves the key in your OS keychain.
2. **Pick a model.** Run `/models`. It first lists the companies: OpenAI and Anthropic (CleoCode's own models, billed in credits), then each provider you have a key for, with its model count. Pick one to see its models; **‹ All providers** goes back.
   - With your own key for OpenAI or Anthropic, both kinds of model appear under that company, and each row is tagged `credits` or `your key`.
   - Typing on the provider list also finds models from every provider, shown as `NVIDIA › Kimi K3.1 Pro`.
   - Featured models come first. Type to search the rest.
   - Each row shows badges: `tools` (or `chat only`), `reasoning`, context size, and price per 1M tokens in/out.
   - **Custom model id…** lets you enter any id the provider accepts, for example `openrouter:some/new-model`.
3. **Chat as usual.** The status bar shows the model. `/usage` shows the cost split between CleoCode credits and your providers.

Your choice of model is remembered in `~/.cleocode/config.json`.

## Providers

| Provider | id | What `/keys` asks for | Where to get a key |
| --- | --- | --- | --- |
| OpenAI | `openai` | API key | platform.openai.com/api-keys |
| Anthropic | `anthropic` | API key | console.anthropic.com/settings/keys |
| Google (Gemini API) | `google` | API key | aistudio.google.com/apikey |
| NVIDIA | `nvidia` | API key (`nvapi-…`) | build.nvidia.com → API Keys (includes free trial credits) |
| xAI, Mistral, Groq, DeepSeek, Together AI, Fireworks, DeepInfra, Cerebras, Moonshot, Alibaba, Cohere, Hugging Face, Z.ai, Meta | see `/keys` | API key | the provider's console; `/keys` shows the link |
| OpenRouter | `openrouter` | API key (`sk-or-…`) | openrouter.ai/settings/keys. One key for ~340 models from every major lab. Featured picks (Claude, GPT, Gemini, Grok, DeepSeek, Kimi, GLM, Qwen) come first in `/models`; the key check uses `/api/v1/key`. Requests carry the `X-Title: CleoCode` app tag |
| Vercel AI Gateway | `vercel` | API key | vercel.com/dashboard/ai-gateway |
| Azure OpenAI / Azure AI Foundry | `azure` | API key + resource name | Azure portal → your resource → Keys and Endpoint. The resource name is the `<name>` in `https://<name>.openai.azure.com` |
| Amazon Bedrock | `amazon-bedrock` | Bedrock API key + AWS region (e.g. `us-east-1`) | AWS console → Bedrock → API keys. Model access must be enabled in that region |
| Google Vertex AI | `google-vertex` | Vertex express-mode API key | console.cloud.google.com/vertex-ai/studio/settings/api-keys. Gemini models only |
| Everything else in models.dev | its models.dev id | API key | the link `/keys` shows (the provider's docs page) |

Notes on these providers:

- **Amazon Bedrock:** CleoCode never uses your AWS access keys or profiles, only the Bedrock API key.
- **Google Vertex AI:** Vertex in CleoCode works only with an express-mode key, not with service accounts or `gcloud` logins. Other Vertex models (Claude, Llama, Mistral) need Google Cloud sign-in and are not listed.
- **Not supported:**
  - local providers (Ollama, LM Studio);
  - providers whose URL depends on your account, such as Cloudflare, Databricks, Snowflake and SAP AI Core;
  - subscription logins (ChatGPT, Copilot).

  See the follow-ups in the plan.

### Using an environment variable instead

If a provider's key is already in your environment (for example `OPENAI_API_KEY`), `/keys` offers **Use $OPENAI_API_KEY**. CleoCode then remembers only the variable's name, never the key.

`CLEOCODE_<PROVIDER>_API_KEY` (for example `CLEOCODE_NVIDIA_API_KEY`) is always read as a fallback. It is never written to.

Commands that the agent runs (`bash`, `grep`) do not see these variables.

## How your key is stored and sent

| Where | What |
| --- | --- |
| OS keychain (service `dev.cleocode.cli`) | The key itself: macOS Keychain, Windows Credential Manager, or Secret Service / libsecret on Linux |
| `~/.cleocode/keys.json` | Not secret: the last 4 characters, extra fields (region, resource name), status, and the env var name if you chose one |
| Each chat request | The key for the selected model's provider only, in the `x-cleocode-provider-credential` header, over HTTPS |
| CleoCode server | Uses the key for that one request, then drops it. It is never saved or logged. See [Security](#security) |
| Key check | Sent straight from your computer to the provider; the CleoCode server never sees it |

## Billing and usage

- With your own key, the provider bills you. CleoCode doesn't check your credits balance and doesn't charge credits.
- The cost shown is an estimate from catalog list prices. Discounts, free tiers, NVIDIA trial credits and long-context surcharges are not included.
- Some models have no known price, such as custom ids and some free tiers. Their tokens are still counted, but the cost shows as `n/a`, for example `12.4k tok ($0.0420 + n/a)`. See [cost estimation](cost-estimation.md#credits-vs-your-own-keys).
- `/usage` splits the current session into "CleoCode credits" and "Billed by your providers", with a line per provider.

## Models without tool calling

Some models cannot call tools. These include custom ids, which are always sent without tools because CleoCode can't confirm their tool support.

- They show a `chat only` badge in `/models`, and picking one shows a short notice. They are hidden from the BUILD-mode list.
- They can answer, but cannot read, search or edit files in either mode. They are told so, and ask you to paste code or switch models instead of writing fake tool calls.
- To show them a file anyway, mention it: `@src/app.ts` attaches its contents to your message (see [usage](usage.md#mentioning-files-with-)).
- For work on your project, use a model with the `tools` badge, such as the free Nemotron 3.5 Super VL.

## Troubleshooting

| You see | Meaning | Fix |
| --- | --- | --- |
| `No <provider> key is set up. Run /keys to add it.` | The model needs a key you haven't added | `/keys` → the provider → **Set key** |
| `<provider> rejected your key. Run /keys to update it.` (`byok_invalid_key`) | The provider answered 401/403. The key is marked invalid in `/keys` | Create a new key and set it again. You stay logged in to CleoCode |
| `<provider> says your account is out of credits or quota.` (`byok_quota`) | Your provider account has no balance (NVIDIA: trial credits used up) | Top up with the provider. CleoCode credits don't help here |
| `Rate-limited by <provider>.` (`byok_rate_limited`, inside the reply) | The provider's own limit | Wait, or move to a higher tier with the provider |
| `Too many requests with your own keys. Try again in Ns.` (HTTP 429) | CleoCode's own limit (30 a minute, 1,000 an hour) | Wait the time shown |
| `Your provider keys are only sent over HTTPS` | `API_URL` is a plain `http://` remote server | Use `https://`. `http://localhost` is fine for development |
| `<provider> does not know this model.` (`byok_model_not_found`) | Wrong id, or Bedrock model not enabled in that region | Check the id and region |
| `<provider> refused this request: your key may not have access to this model.` (`byok_model_forbidden`) | The key works but lacks access to this model | Enable the model in the provider's console, or pick another |
| `<provider> timed out` / `Could not reach <provider>` | Network problem or provider outage | Try again; check the provider's status page |
| `This provider needs region / resourceName` | Azure or Bedrock key saved without the extra field | `/keys` → the provider → **Set key** again |
| `No system keychain is available to store the key.` | Linux without a Secret Service (headless, WSL, containers) | Install and unlock `gnome-keyring` or KeePassXC with Secret Service, or set `CLEOCODE_<PROVIDER>_API_KEY` in your environment |
| `The CleoCode server at … doesn't support your own keys` | The server is an older build (or a dev server started before this branch, which `bun --hot` doesn't fully reload) | Restart `bun run dev:server`, or deploy the new server |
| NVIDIA: `rejected your key` although `/keys` once said valid | Before this fix, NVIDIA's check used `/v1/models`, which accepts any key | `/keys` → NVIDIA → **Check** (now a real check). If it says rejected, create a new key at build.nvidia.com |
| The key check says `unchecked` | The provider has no free check endpoint, or needs more details | Fine: the key is confirmed on your first message |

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
  endpoint), where every value must match a strict pattern;
- for Google Vertex, anything but Gemini through `@ai-sdk/google-vertex`:
  only those models accept express-mode API keys (`PROVIDER_PACKAGES`).

### Checking coverage

- `bun run --cwd packages/server byok:coverage` resolves every catalog model
  through the chat route's factory with placeholder credentials, offline.
  Currently: all 310 providers and 8,418 models resolve.
- `bun run --cwd packages/server probe:providers [provider[:model] ...]` sends
  one real tool-call request per provider that has a key in your environment
  (about 25 popular providers by default) and suggests overlay changes. It
  uses your keys and a few tokens; keys are never printed.
- `probe:nvidia` does the same in more depth for NVIDIA's curated models.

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

## Security

- **Keys stay on your device.** `/keys` saves each key in the OS keychain (macOS Keychain, Windows Credential Manager, libsecret on Linux). `~/.cleocode/keys.json` only holds the last 4 characters and the key's status.
- **In transit.** With each request the CLI sends the key for the model you picked, and only that one, in the `x-cleocode-provider-credential` header. It refuses to send keys over plain `http://`, except to `localhost` for development.
- **On the server.** The key is used for that one request and then dropped. It is never written to the database, the console or Sentry:
  - Sentry runs with `sendDefaultPii: false`.
  - The scrubber in `server/src/lib/sentry-scrub.ts` removes credential, authorization and cookie headers, and key-shaped strings, from errors, transactions, spans, logs and breadcrumbs.
  - Tests check this: `sentry-scrub.test.ts`, `no-key-leaks.test.ts` and `routes/chat.test.ts`.
- **Provider errors.** Before they reach you, the key is removed from the message and the error is mapped to a `byok_*` code. These errors are never HTTP 401 or 402, so a bad provider key can't log you out of CleoCode.
- **Tools.** Commands that the model runs through `bash` and `grep` don't see your provider key variables (`CLEOCODE_*_API_KEY`, `*_API_KEY`).
- **Rate limit.** Chats with your own keys cost no CleoCode credits, so each user is limited to 30 requests a minute and 1,000 an hour. Above that, the server answers `429` with the code `byok_rate_limited` and a `Retry-After` header.
  - Change the limits with `BYOK_RATE_LIMIT_PER_MINUTE` and `BYOK_RATE_LIMIT_PER_HOUR`.
  - The counter is per server process.

## Revoking a key

If a key may have leaked, or you no longer want CleoCode to use it:

1. **Revoke it at the provider.** This is the step that actually stops the key from working. Deleting it in CleoCode only removes your local copy.
   - OpenAI: platform.openai.com → API keys
   - Anthropic: console.anthropic.com → API Keys
   - Google: aistudio.google.com → API keys
   - NVIDIA: build.nvidia.com → API Keys
   - Others: the provider's dashboard
2. **Remove it from CleoCode.** Open `/keys`, select the provider and choose **Delete**. This deletes it from the keychain and from `keys.json`.
   - If the key came from an environment variable (`CLEOCODE_<PROVIDER>_API_KEY` or the provider's own variable), unset that variable too. CleoCode never stores those keys.
3. **Add the new key** with `/keys` → **Set key**. **Check** confirms that the provider accepts it.

CleoCode's server never stores your key, so there is nothing to revoke on the CleoCode side.

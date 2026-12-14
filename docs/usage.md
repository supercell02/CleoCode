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

`/models` has two levels. First the companies: **Free** (no credits needed, listed first), then OpenAI, Anthropic, xAI and Google Gemini for CleoCode's own models (`SUPPORTED_CHAT_MODELS`, default `gpt-5.4`, billed in credits), each provider you have a key for (with a model count), and "Add a provider key". A company with both credit models and your own key lists both, tagged `credits` / `your key`. Pick a provider to see its models (catalog models, featured first); **‹ All providers** goes back. Your current provider and model are pre-selected. Typing on the provider list also searches models across all providers. Badges show `tools` (or `chat only` for models that can't read or edit files), `reasoning`, context size and price per 1M tokens in/out (`free` for free models). Picking a `chat only` model shows a short notice. **Custom model id…** accepts any `provider:modelId`. In modes that edit files (Build, Debug, YOLO), models without tool calling are hidden. The choice is saved in `~/.cleocode/config.json`.

## Modes

Pick a mode with `/agents`; **Tab** switches between Build and Plan. The mode shows in the status bar and colours the input bar.

- **Build**: makes changes. Before each file write, edit or shell command it shows what it will do and waits: **y** (or Enter) allow, **a** allow that tool for the rest of the session, **n** (or Esc) decline. A declined call is not retried; the model stops and asks you.
- **Plan**: reads the code and proposes a plan; never edits.
- **Ask**: answers questions about the code; never edits.
- **Review**: reviews the code you name, or your uncommitted changes (`git status`/`git diff`), and reports bugs with file and line; never edits.
- **Debug**: reproduces a bug, finds the root cause, then makes the smallest fix. Asks before writes and commands, like Build.
- **YOLO**: Build without the approval prompts. Writes and commands run straight away.

## Skills

A skill is a folder with a `SKILL.md`: reusable instructions for one kind of task (release notes, a deploy checklist, filling PDFs…).

```markdown
---
name: release-notes
description: Write release notes from the git log. Use when asked for a changelog.
---
1. Run `git log --oneline <last tag>..HEAD`.
2. Group the commits into Features, Fixes and Other…
```

- Put it in `.cleocode/skills/<name>/SKILL.md` in the project, or `~/.cleocode/skills/<name>/SKILL.md` for every project. Skills in `.claude/skills` and `.agents/skills` work too (same format as Claude Code and opencode). A project skill wins over a user skill with the same name.
- The model sees each skill's name and description and loads the full instructions with its `skill` tool when a task matches (`✦ Skill release-notes` in the chat). Other files in the skill folder (scripts, templates) are listed for it to read.
- Mention a skill yourself with `@skill:<name>`: typing `@rel` suggests it next to files. Its instructions are attached to your message, also for `chat only` models.
- `disable-model-invocation: true` in the frontmatter keeps a skill out of the model's list; only `@skill:` uses it. A skill without a description is also only used through `@skill:`.
- `/skills` lists every skill found, where it lives and whether the model can load it. Enter puts `@skill:<name>` in the input bar.

## MCP servers

CleoCode connects to [MCP](https://modelcontextprotocol.io) servers and gives their tools to the model as `<server>_<tool>`, like opencode.

```json
{
  "mcp": {
    "servers": {
      "fs": { "type": "local", "command": ["npx", "-y", "@modelcontextprotocol/server-filesystem", "."] },
      "tracker": {
        "type": "remote",
        "url": "https://example.com/mcp",
        "headers": { "Authorization": "Bearer {env:TRACKER_TOKEN}" }
      }
    }
  }
}
```

- Put it in `~/.cleocode/mcp.json` (all projects) or `.cleocode/mcp.json` (this project). The `{ "mcpServers": { "fs": { "command": "npx", "args": [...], "env": {...} } } }` shape works too. `{env:NAME}` and `${NAME}` read environment variables. `"disabled": true` turns a server off; `"timeout"` (ms) changes the 30 s start-up limit.
- Servers start in the background when CleoCode starts. A local server gets your environment without provider API keys (like `bash`); give it what it needs in `environment`/`env`.
- **Project servers wait until you trust the project**: open `/mcp` and press Enter on one. A cloned repository's config could otherwise run any command or send your tokens to any URL. The choice is saved in `~/.cleocode/mcp-trust.json`.
- `/mcp` shows each server's status and tool count; Enter retries a failed server.
- Modes apply: Plan, Ask and Review only get MCP tools the server marks read-only. Build and Debug ask before every other MCP call (showing its arguments); YOLO doesn't ask.

## Chat display

- While a reply is being generated, each tool call shows as one line: `→ Read src/index.ts`, `✱ Grep "TODO" in src`, `← Edit src/a.ts`, `$ bun test` (`…` while running, red with the first error line if it failed). Once the reply is done, only the answer stays.
- The model's thinking text is never shown; a `⠹ Thinking…` indicator appears while it thinks.
- Answers render markdown: `**bold**`, `*italic*`, `***both***`, `~~strike~~`, `` `inline code` ``, headings (also `===`/`---` underlined), bullet, numbered and task lists (`- [ ]`, `- [x]`), nested quotes, rules, tables (aligned to the terminal width; wide cells wrap) and `\` escapes. Links show their address after the label, e.g. `docs (https://…)`; images show as `image: alt (file)`. Fenced code blocks (```` ```ts ````), also inside list items, appear in a panel with the language as a label; TypeScript, JavaScript and Markdown are syntax-highlighted.
- In Plan, Ask and Review mode the model quotes the code it talks about in such blocks, exactly as written, without editing files.

## Mentioning files with `@`

- Type `@` in the input bar to pick a file or folder: `@` alone lists the project's top level, `@home` searches the whole project by name, `@src/scr` browses `src/`. ↑/↓ to move, Tab or Enter to complete (a folder keeps the list open), Esc to close. `node_modules`, `.git`, build and cache folders are skipped.
- On send, every `@path` inside the project is attached to the message: a file's contents, or a folder's listing. Every model sees it, including `chat only` models. The chat shows `↳ attached <path>`, not the contents.
- Not attached (with a notice): secrets-like files (`.env`, `*.pem`, `*.key`, `id_rsa`, `.npmrc`; `.env.example` is fine), binary files, missing paths and paths outside the folder CleoCode was started in. Limits: 50,000 characters per file, 150,000 per message; longer files are cut and say so.
- Attached contents are sent to the model's provider and saved with the session, like the rest of the conversation.

## Your own keys

`/keys` adds, checks, and deletes provider keys (stored in the OS keychain). Full guide: `byok.md`.

## Token usage and cost

- Each assistant message footer shows its tokens and estimated USD, e.g. `› 1.2k tok ($0.0034)`.
- The status bar at the bottom shows the running session total once the session has used tokens (a new session shows none) and updates after each completed message; it turns red above $0.50.
- `/usage` opens a dialog with the current session, your last 20 sessions (select one to open it) and `Open billing portal`. When a session used your own keys it is split into "CleoCode credits" and "Billed by your providers" (per provider).
- Tokens from models without a known price show as `n/a`: `12.4k tok ($0.0420 + n/a)`.
- Details: `cost-estimation.md`.

## Auth / billing in CLI

- HTTP client (`packages/cli/src/lib/api-client.ts`) attaches `Bearer <token>` from local auth store, clears on 401.
- OAuth helpers in `packages/cli/src/lib/oauth.ts`, `auth.ts`.
- Upgrade/checkout opens Polar checkout/portal URLs from `POST /billing/checkout`, `POST /billing/portal`.

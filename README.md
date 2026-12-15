# CleoCode

CleoCode is a modern, extensible CLI tool built with **Bun** and **OpenTUI** for elegant, interactive, and scriptable terminal workflows.

## Vision

Empowering developers and teams with:
- Modern terminal user interfaces
- Fast, scriptable interaction with core development workflows
- Secure and extensible architecture

---

## Feature Highlights

- **Elegant CLI powered by Bun & OpenTUI**  
  Enjoy fast and interactive terminal experiences.
- **Workspace-aware commands**  
  Operations run with awareness of your workspace structure and configuration.
- **Easy project bootstrap and dependency management**  
  Streamlined Bun-powered setup for fast workspace onboarding.
- **Token usage and cost estimates**  
  Per-message and running session totals in tokens and USD, plus `/usage` history (see `docs/cost-estimation.md`).
- **Bring your own key**  
  Use your own key for OpenAI, Anthropic, Google, NVIDIA and ~300 more providers (models.dev catalog). Add keys with `/keys`, pick models with `/models`; your provider bills you, no CleoCode credits used (see `docs/byok.md`).
- **Free and built-in models**  
  CleoCode-billed models from OpenAI, Anthropic, xAI (Grok) and Google (Gemini), plus free models that need no credits.
- **Six modes**  
  Build, Plan, Ask, Review, Debug and YOLO, picked with `/agents` (Tab toggles Build/Plan). Build and Debug ask before each write or command (see `docs/usage.md`).
- **Skills and MCP servers**  
  Reusable `SKILL.md` instructions the model loads when a task matches (or you mention with `@skill:name`; `/skills` lists them), and tools from MCP servers in `~/.cleocode/mcp.json` (`/mcp`). Compatible with Claude Code and opencode skill folders (see `docs/usage.md`).
- **`@file` mentions**  
  Type `@` to pick a file or folder with autocomplete; its contents go with your message (see `docs/usage.md`).
- **Readable answers**  
  Code blocks with syntax highlighting, formatted text, compact tool-call lines and a `Thinking…` indicator while the model works.

---

## Prerequisites

- **Bun** v1.0+ — [Install Bun](https://bun.sh)

---

## Project Setup

1. **Clone the repository**
    ```bash
    git clone https://github.com/supercell02/CleoCode
    cd CleoCode
    ```

2. **Configure**
    ```bash
    cp .env.example .env
    ```
    Fill in `.env` (see [docs/configuration.md](docs/configuration.md)). `DATABASE_URL` must be set before installing.

3. **Install dependencies and create the tables**
    ```bash
    bun install
    bun run db:push
    ```

---

## Usage & Development

### Run the CLI in watch mode

```bash
bun run dev:cli
```

The CLI auto-restarts on file changes to speed up local development.

### Link CLI globally

To use the `cleocode` command anywhere on your system:

```bash
bun run link:cli
```

After linking, you can run:

```bash
cleocode
```

from any terminal.

### Project Structure

```
CleoCode/
├── packages/
│   ├── cli/                  # Main CLI application
│   │   └── src/
│   │       └── index.tsx     # Entry point
│   └── ...
├── package.json             # Root workspace configuration
├── README.md                # This file
└── ...
```

### Available Scripts

| Script                | Description                        |
|-----------------------|------------------------------------|
| `bun run dev:cli`     | Start CLI in watch mode            |
| `bun run link:cli`    | Link CLI globally as `cleocode`    |
| ...                   | ... (see package.json for more)    |

---

## Security & Privacy

- User credentials and config are only stored locally and never shared without explicit user action.
- Provider API keys (BYOK) live in your OS keychain. They are sent only with requests for that provider's models, only over HTTPS, and the server never stores or logs them (see `docs/byok.md#security`).

---

## Contribution Guide

We welcome issues and pull requests! To contribute:
1. Fork and clone this repository.
2. Create a new feature or bugfix branch.
3. Make your changes following the project's folder structure and style.
4. Write/update descriptive tests where appropriate.
5. Open a PR – describe your changes clearly.

For questions or suggestions, please open an issue.

---

## Community & Support

- Issues & feature requests: [GitHub Issues](https://github.com/supercell02/CleoCode/issues)
- Discussions: Coming soon!
- Contact maintainer: [amar@fremn.com] (update as needed)

---

## Coming Soon

- Browser-login access (ChatGPT / Claude subscriptions)
- Local models (Ollama, LM Studio)

For details and early plans, see `docs/features.md` or open an issue.

---

## License

This project is licensed under the [Apache License, Version 2.0](LICENSE).

---

## Roadmap / Changelog

- Future updates and release notes will appear here!

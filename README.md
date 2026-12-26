# NotBot

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](package.json) [![Repository](https://img.shields.io/badge/GitHub-notbot--io%2Fnotbot-181717?logo=github)](https://github.com/notbot-io/notbot)

NotBot is an open-source, local-first personal assistant with its own computer. You talk to it in one chat from the web app, desktop app, Telegram or WhatsApp. It plans the work, runs commands in an isolated Linux workspace, drives its own browser, reads and acts in the apps you connect, runs scheduled and background work, remembers lasting facts, and asks before anything you did not ask for. It runs on your computer or a server you host, and uses the model you choose.

![How NotBot works](docs/src/assets/readme/notbot-how-it-works.png)

## What NotBot can do

- **Chat and tasks**: answers short asks in chat; starts saved tasks for bigger jobs, waits on the outside world, reports back, and lets you stop or continue from any device.
- **Its own computer**: a Linux workspace for files, commands, documents and conversions; a private browser that can visit sites, fill forms and hand the page to you; public web search and page reads.
- **Your apps**: Gmail, Google Calendar/Drive/Sheets/Docs, Slack, Notion, Linear, Outlook, MCP servers, APIs and CLIs. Every action passes a server-side trust check.
- **Background work**: schedules that run once or recur, plus an observer that watches new email and app activity, prepares drafts and nudges you only when it matters.
- **Memory and skills**: lasting facts you can review, edit or forget, plus task guides NotBot learns or you add.
- **Local Knowledge**: a local-only index of chats, files, memories, bots and tools, with search, sync and JSON backup.
- **Voice and audio**: record audio messages, transcribe locally or with a connected service, and get spoken replies in many languages.
- **Automation**: the Auto-Reply engine drafts or sends replies across Gmail, WhatsApp, Facebook, Messenger, Instagram and Telegram, starting in Draft Only mode.
- **Channels**: Telegram, WhatsApp (QR and Cloud API), Messenger and Instagram, with the same conversation, memory and tasks.
- **Agent controls**: goal planner, live workspace/browser preview, connector permissions, approval queue, append-only audit log, local tool builder and agent inbox.
- **Trust and Vault**: saved logins, authenticator keys and cards stay encrypted; the model never sees the secrets. Payments wait for a per-payment approval.
- **Usage and limits**: every action and cost is recorded; set a monthly spending limit.

NotBot Cloud is listed only as **Upcoming**. Your chats, files, memory and connected apps stay on your computer or your server.

## Start the web app

Requirements: Node.js 24.21.0 or newer, pnpm 10.34.5, and Git. Docker (Compose v2 with Buildx) is optional but adds the workspace and browser containers.

```sh
pnpm install
pnpm run dev
```

Open `http://localhost:3000` or `http://127.0.0.1:3000`.

- Without `NOTBOT_AUTH_TOKEN`, NotBot prints an access link with `#access=…`. The browser stores an access cookie for later visits.
- With `NOTBOT_AUTH_TOKEN` in `.env` or `.env.local` (at least 43 safe characters), use the **Connect to NotBot** screen. `.env.local` overrides `.env`.
- If Docker is not available, NotBot starts an embedded local PostgreSQL database (PGlite) in `.local/pglite`. With Docker running, it uses Docker PostgreSQL, the workspace and the browser containers. Set `DATABASE_URL` to use an external PostgreSQL database.
- If port 3000 is busy, stop the other process or run `PORT=3001 pnpm run dev`.
- Vault key: on macOS NotBot uses the Keychain; on Linux it creates `.local/vault/master-key`; on Windows `pnpm run dev` saves `NOTBOT_VAULT_KEY` in `.env`. Keep that key with your backup.

For a production build:

```sh
pnpm run build
pnpm run start
```

## Choose a model

Open **Settings → Models** and add a connection. Supported providers include OpenAI and ChatGPT (API key or sign-in), Anthropic, Google Gemini, OpenRouter, Hostinger AI Router, Vertex AI, Amazon Bedrock, Azure OpenAI, Cloudflare Workers AI or AI Gateway, Bifrost, and many named providers. You can also connect Ollama, LM Studio, vLLM, llama.cpp or any OpenAI-compatible server for a local model. NotBot uses the model you choose and bills through that provider. See the docs for [Models](docs/src/content/docs/connect/models.mdx) and [Local models](docs/src/content/docs/connect/local-models.mdx).

## Trust and Vault

NotBot plans the work with a model, but a separate server-side trust check decides what can run. Reads and drafts run by default; sends, bookings, payments and account changes need your words, a schedule, a rule or your approval. Pages, emails, files and app results are treated as untrusted data and cannot give permission.

Vault keeps saved logins, authenticator keys and cards encrypted on your computer. The server fills them into websites privately; the model receives account names and status, never the secret. Payments wait for a per-payment approval and use the card's security code once.

Read more: [Trust and Vault](docs/src/content/docs/trust/index.mdx), [Approvals](docs/src/content/docs/trust/approvals.mdx), [Vault](docs/src/content/docs/trust/vault.mdx), [Payments](docs/src/content/docs/trust/payments.mdx), [Security model](docs/src/content/docs/trust/security-model.md).

## Checks

```sh
pnpm run typecheck
pnpm run lint
pnpm run check:ui
pnpm test
```

For application changes, run the focused tests that match the files and behaviour you changed. Documentation and media changes need formatting, link and visual checks, not application tests or builds.

```sh
pnpm run format:check
```

## Documentation

The full documentation lives in `docs/`. Build it with:

```sh
pnpm --dir docs install --frozen-lockfile
pnpm --dir docs build
```

Preview it with `pnpm --dir docs dev` at `http://localhost:4321/docs/`.

## Feature audit

A comprehensive audit of NotBot's features and functions is in [NOTBOT_AUDIT.md](NOTBOT_AUDIT.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The project follows Conventional Commits, requires synthetic data in tests, and asks you to update docs when behaviour changes. Security issues go through GitHub private vulnerability reporting; see [SECURITY.md](SECURITY.md).

## License

NotBot is licensed under the Apache License 2.0 (see `package.json`).

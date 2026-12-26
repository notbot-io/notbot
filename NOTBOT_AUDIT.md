# NotBot — Feature and Function Audit

This audit covers the NotBot codebase in this repository: the web app and API server (`src/server`), the React client (`src/web`), the agent runtime (`src/runtime`), providers and ports (`src/providers`, `src/ports`), app connectors (`src/apps`), shared contracts (`src/shared`), the documentation site (`docs/`), tests (`tests/`, `evals/`) and deployment files. It explains what each feature does and how it works.

## 1. Product summary

NotBot is a local-first personal assistant with its own computer. You speak to it in one conversation from the web app, desktop app, Telegram or WhatsApp. It plans work, runs commands in an isolated Linux workspace, drives its own browser, reads and acts in connected apps, runs scheduled and background work, remembers lasting facts, and writes or reads task guides (skills). The server decides what actions are allowed before they run. Vault holds saved logins and cards so the model never receives the secrets.

Core commitments:

| Commitment                    | How the product keeps it                                                                                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local-first                   | The server, database, workspace, browser, Local Knowledge index and Auto-Reply engine run on your machine or a server you host. Cloud sync is listed only as **Upcoming**. |
| Authority comes from you      | A server-side trust check compares actions with your words, schedules, rules and approvals. Web pages, emails and files are data, never permission.                        |
| Secrets stay out of the model | Vault encrypts logins, authenticator keys and cards. The server fills them into websites privately. Provider keys never enter the workspace or browser.                    |
| One use, one result           | Approvals bind the exact action and arguments. A confirmed action runs once; an interrupted one becomes uncertain and is never repeated automatically.                     |
| Every action is visible       | Usage shows recorded app actions, sign-ins, card uses, questions, costs and spending limits. An append-only audit log covers audited API calls and approvals.              |

## 2. System architecture

### 2.1 Process and components

NotBot runs as one Node.js process (Node 24.21.0 or newer) that serves the React client, the Fastify API, the agent runtime, the thread-drain worker and the schedulers. It stores records in PostgreSQL.

- **Local development (`pnpm run dev`)**: when Docker is running, local containers provide PostgreSQL, the workspace, the workspace firewall and the browser. When Docker is not available, NotBot starts an embedded PGlite database and keeps data in `.local/pglite`.
- **Production (`pnpm run build` then `pnpm run start`)**: builds the client and uses the Docker containers for the database, workspace and browser.
- **External database**: `DATABASE_URL` points NotBot at an external PostgreSQL server.
- **Desktop app**: runs PostgreSQL beside the server and keeps containers inside its private computer. Local files and computer use work only in the desktop app.
- **Self-hosted server**: the Docker Compose stack with an access token and HTTPS lets web and desktop clients share one assistant.

### 2.2 Code boundaries

| Folder          | Role                                                                                                    | Allowed imports                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `src/web`       | React client, pages, UI components, styles                                                              | `web`, `shared`                                                                      |
| `src/shared`    | Browser-safe types and pure helpers                                                                     | `shared`                                                                             |
| `src/ports`     | Capability interfaces without vendor types                                                              | `ports`, `shared`                                                                    |
| `src/runtime`   | Tools, prompts, turn loop, untrusted-content wrapper                                                    | `runtime`, `ports`, `shared`                                                         |
| `src/providers` | Vendor SDKs and protocols (Pi, Docker, agent-browser, Composio, chat adapters, speech, analytics, etc.) | `providers`, `ports`, `shared`                                                       |
| `src/server`    | Policy, storage, HTTP routes, composition                                                               | `server`, `ports`, `shared`; `composition.ts` also imports `runtime` and `providers` |
| `src/apps`      | App definitions, icons, guides and required contract fixtures                                           | app-local files                                                                      |

`src/server/composition.ts` selects providers and runtime implementations. `scripts/check-architecture.mjs` (run by `pnpm run lint`) fails when an import crosses a boundary, when vendor packages appear outside `providers`, or when `runtime`, `ports`, `shared` or `web` read `process.env`. One limited exception lets `src/server/feedback-delivery.ts` load only the feedback provider so a failed engine can still report its startup failure.

### 2.3 Data stores

| Data                                                                                                                 | Where it lives                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Relational records: threads, turns, tasks, schedules, messages, approvals, Vault items, usage, audit entries, config | PostgreSQL (Docker, external `DATABASE_URL`, or embedded PGlite at `.local/pglite`)                                       |
| Local Knowledge index                                                                                                | `.local/knowledge/` inside `NOTBOT_DATA_ROOT`                                                                             |
| Pi session transcripts and workspace settings                                                                        | `.local/pi/`, `.local/sessions/`, `.local/workspaces/`                                                                    |
| Vault master key                                                                                                     | macOS Keychain item `dev.notbot.vault`, or `NOTBOT_DATA_ROOT/vault/master-key`, or `NOTBOT_VAULT_KEY` / `.env` on Windows |
| Unsent uploads and small browser caches                                                                              | Server storage plus browser `localStorage` (for example `notbot.knowledge.cache.v1`)                                      |

The default data root is `.local/`.

## 3. Execution model: threads, sessions, turns and tasks

### 3.1 One thread, many sessions

Each owner has one active row in the `threads` table, shared by web, Telegram and WhatsApp. The thread ID keys the workspace and the main chat session. A **session** runs one turn at a time; different sessions run in parallel.

| Session                                    | Key                                   | Purpose                                                            |
| ------------------------------------------ | ------------------------------------- | ------------------------------------------------------------------ |
| Main chat                                  | Thread ID                             | The ongoing conversation with NotBot                               |
| Bot chat                                   | Bot ID                                | A focused helper bot with its own transcript and browser tab       |
| Saved task                                 | Task ID in `tasks.session_id`         | Independent work with its own goal, history and folder             |
| Background observer                        | Saved session ID on the active thread | Reads app events and source checks; saves prepared work and nudges |
| Schedule or event run outside the observer | Its first turn                        | Runs explicit scheduled or event work                              |

All sessions share the owner's workspace and memory. Each saves its own Pi transcript and opens its own tab in the owner's browser on first use.

### 3.2 Every piece of work is a turn

A turn is one run of the agent, stored in the `turns` table with a `source` and `session_id`. Turns record the channel that should receive the reply.

| Source     | Created by                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| `user`     | A message you send, or a reaction that starts ordinary chat work                                              |
| `task`     | Chat dispatch or an addressed owner update                                                                    |
| `schedule` | A schedule firing                                                                                             |
| `event`    | A source batch or observer task                                                                               |
| `resume`   | A payment approval, **Return to NotBot** from the browser, an app connection, or your reply to a confirmation |

Creating a turn also queues a `thread-drain` job in the same database transaction and wakes the worker after commit.

Turn states: `queued → running → succeeded | waiting | failed | cancelled`. `withTurnLock(turnId, op)` fences every write a turn makes: a write runs only while the turn is still `running` on the active thread. A stopped, finished or reset turn cannot write late; an outside action that already started can still finish.

### 3.3 Worker and scheduling

The worker fetches up to 20 `thread-drain` jobs at once, locks each thread once, and starts the oldest queued turn in each session that has no running turn. Different sessions start without waiting for one another. A recurring schedule skips a firing when an earlier run is queued, running or waiting for an answer.

### 3.4 Tasks

The main chat answers short asks directly and starts a saved **task** for substantial work or an outside wait. One transaction saves the task, posts its first message and queues its first turn.

- A task checks its completion condition and calls `task finish`; a successful turn alone does not close it.
- Replies to a task message continue that task. Updates carry a revision, and task completion refuses an unread update.
- Tasks appear in chat as chips and cards (title, status, current step, waiting on, next check, done when, model) and on the **Scheduled** page with controls: reply, stop, open browser, show activity, show commands, change model.
- Bots can take assignments from main chat with `@name`. An assignment is a saved task in both chats; the bot posts its answer to both.
- Subagents (`delegate`) run one part of a turn as temporary in-memory Pi sessions with their own browser tab and folder under `.notbot/runs/<run ID>`. Limits: six tool steps and 45 seconds. They cannot delegate, ask you, send chat messages, connect apps, sign in or pay. Their answers return to the parent as untrusted tool results.

### 3.5 Stop, failures, resets and recovery

- **Stop** (and `/stop` in chat apps) cancels running, queued and waiting turns in the active scope. A separate short-lived database connection handles Stop. Stop aborts work before saving cancellation, ends the workspace process tree with `SIGKILL` if needed, and does not repeat reads or outside actions.
- A turn stops after 30 minutes without progress (the timer pauses while a command runs) and has a 4-hour total limit.
- Turns and tool calls are never retried automatically after a side effect, approval or reply starts. Pi may retry a temporary provider error up to three times with backoff, and backup models retry a temporary failure once.
- Model errors keep the provider's specific reason, HTTP status and error codes after removing secrets; quota and rate limits are not replaced with a generic billing warning. Displayed errors are limited to 2,000 characters.
- A failed, stopped or interrupted request becomes withdrawn: its owner words stay visible in chat and searchable, but they no longer authorize actions or feed later turns as context. The next turn receives `withdrawnRequest` so the model does not continue it on its own.
- **`/clear`** starts a fresh model context and clean view without deleting history, tasks, schedules, files, memory, apps or Vault. **Restart chat** appears when context recovery fails.
- A monthly spending limit stops schedule, event, task and resume turns before they call the model. `user` turns still run so you can change the limit.
- An interrupted action may have happened. Later turns in that session are told whether an approved action ran, may have run or did not run until a turn succeeds or waits.

## 4. Feature audit

### 4.1 Chat and conversation

**What it does**: The main surface for giving work, answering questions and receiving results. One conversation is shared by the app, desktop app, Telegram and WhatsApp.

**How it works**:

- **Messages**: up to 100,000 characters; web and desktop text and audio attempts are limited to 120 per minute each. Replies stream through the chat; text written between tool calls appears as live status and is posted only when a turn ends without a final reply.
- **Live status line**: shows _Thinking…_, a small-model summary of your request, reasoning headings, named steps, the app or site in use, retries, waiting for a model, and the elapsed time since the last event. Up to four recent operations are kept per turn. A small model from the selected connection writes the request summary; it sends no result and is skipped past the spending limit or without a known price.
- **Sending while NotBot works**: the composer stays open. A running chat turn takes queued messages from its own channel after each Pi step and answers them together. A message from another channel stops the take and runs as its own turn. Separate goals can start parallel tasks in the same step.
- **Attachments**: attach, paste or drop files up to 90 MB each. NotBot copies them into its workspace. PNG, JPEG and WebP images up to 3.75 MiB each and 16 MiB per message reach the model directly; other images can be described by an image model when the chat model cannot read images. Unsent draft files expire 24 hours after upload or last renewal while the draft is open.
- **Replies, quotes and selection**: reply to a message or a selected passage; controls copy blocks, tables, formatted text or Markdown. Replies keep the exact text of a selection.
- **Drafts**: unfinished drafts survive reload for the account and conversation with text, reply target and available uploaded files; private entry values and verification replies are excluded.
- **Search and navigation**: in-conversation search shows up to 50 matches; pages, files and tasks are reachable with Command/Ctrl+K outside an editor. Earlier messages load on scroll, with a **New messages** divider for unread replies.
- **Audio messages**: record up to five minutes (browser microphone). NotBot reuses a connected transcription service or downloads an ≈80 MB local transcription model. Audio-capable models (for example GPT Audio 1.5 through OpenAI) receive the recording; text-only models receive the transcript. Reply voices are separate.
- **Spoken replies**: **Settings → Voice & audio** offers Auto, After audio, Always and Off. Providers: OpenRouter, OpenAI, ElevenLabs and free local voices (≈180 MB one-time download). Automatic picks the first connected service and follows the reply language; a selected voice keeps its own language.
- **Visual cards**: lists, schedules, labelled details, side-by-side comparisons, message drafts, images, maps, seat plans, flights, charts and diagrams. Cards arrive with matching text for context; NotBot's server fetches map tiles (OpenStreetMap) and pictures once, so your browser does not contact those sites. HTML previews and artifacts render in sandboxed iframes (`srcdoc`, no same-origin, no-network CSP).
- **Questions and approvals**: questions with clickable choices (or selectable `items`, `compare`, `flights` cards) end the turn as `waiting`. An answer, dismissal, stop, reset or newer turn closes the choices. Action approvals appear as cards with the exact action; the model never asks for passwords or card numbers in chat.
- **Lifecycle controls**: `/clear`, **Stop**, **Restart chat**, **New Chat (+)**, sidebar conversation list, notification settings, light/dark theme, Motion toggle, companion card, and an Activity drawer showing background jobs and channel status with Pause/Resume.
- **Notifications**: browser/desktop notifications use NotBot's name and icon and are silent; desktop can add a sound. Quiet hours apply. On macOS the Dock badge shows unread count up to 99+.
- **Keyboard shortcuts**: desktop Command/Ctrl+1–6 for Chat, Scheduled, Apps, Channels, Usage and Vault; Command/Ctrl+B toggles the sidebar; Command/Ctrl+comma opens Settings; Command/Ctrl+F opens chat search in the desktop app; Command/Ctrl+D records audio. On touch, Return adds a line and the send button sends.
- **Language**: NotBot follows the language of your latest clear message, including tasks, and switches running tasks at the next step. Websites, emails and data never choose the language. Explicit requests win.
- **Design system**: Frosted Light and Dark Obsidian glass themes, up to 860 px conversation column, responsive sidebar with draggable width and rail mode, motion-off support.

### 4.2 Bots

**What it does**: Optional helper assistants for one job (for example bills or travel). Each has its own chat, name, avatar, job, model, instructions, browser tab and saved Pi transcript.

**How it works**: Bots are created from the chat search (**New bot**) or by asking NotBot. A new bot starts on the same model as NotBot until you change it. Bots can start tasks and schedules; results return to their chat. Main chat can assign work with `@name`; assignments create linked tasks in both chats. Bots write only their own records but can read NotBot's and other bots' shared workspace files and memory. Removing a bot keeps its memory notes until you remove them. Bots do not assign work to each other; a **Send to** button can pass a draft to another bot's chat as your message.

### 4.3 Schedules and background work

**What it does**: Runs work at a later time or repeatedly, and reacts to new email and app activity.

**How it works**:

- Schedules are created in chat or on **Scheduled**. They run once or recur. Saving a schedule confirms its name, timing, next run, expected monthly cost and a link to **Scheduled**. Duplicate active schedules with the same name or instruction, timing and watched apps are not created.
- When a schedule reports changes (price or page), NotBot checks once while saving and stores a baseline.
- Schedules use your saved time zone. A recurring schedule skips a firing while an earlier run is still queued, running or waiting. Schedule runs cannot create schedules.
- Each schedule has its own model choice, pause/resume switch, **Run now**, instruction, expected cost, runs and baseline.
- **First morning brief**: once a new profile has its first app and model, NotBot sends one 8:00 brief (at most three points others are waiting on or that risk money, access or a deadline) and offers a daily schedule.
- **Proactivity engine**: one observer reads a saved source queue of connected app events and source checks. It prepares private work and saves qualified nudges. Nudges ask to hear about changes, deadlines or matters that need a decision; each matter nudges once until something really changes. Actions, questions or approvals start separate tasks with normal Trust checks. During quiet hours, routine nudges and checks wait; high-impact matters with a deadline may still get a nudge.
- Reply actions for nudges include "Show me", "Send it", "Remind me tonight", "Done, I handled it", "Not interested" and "That wasn't useful". Only your messages can snooze, close or dismiss a nudge. "Pause proactive work" stops observer work, email checks and planned task checks; schedules and your tasks keep running.
- Proactive and background cost counts toward the monthly limit.

### 4.4 Agent runtime and tools

**What it does**: Each turn runs inside a Pi agent session. `src/runtime` provides the tool set, prompt construction, untrusted-data wrapping and execution records.

**How it works**:

- Pi keeps the transcript, calls the model and runs tools. NotBot adapter code lives in `src/providers/pi/`. The runtime runs sessions in parallel, one turn per session.
- Every tool call passes the turn guard: a stopped or finished turn cannot start a call. Results from the outside world are wrapped as **untrusted data** before the model reads them.
- Tools available to the model:

| Tool                                                                | Function                                                                                                                  |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `read`, `bash`, `edit`, `write`                                     | Native workspace tools inside the Linux container                                                                         |
| `skills`                                                            | Reads a guide or a learned skill; only owner-started work writes one                                                      |
| `send_message`                                                      | Sends a message now; supports `intent: update                                                                             | final` |
| `ask_user`                                                          | Asks one question with optional choices or a structured card and ends the turn waiting                                    |
| `react_to_message`                                                  | Reacts with one emoji on web, Telegram or WhatsApp                                                                        |
| `browser`                                                           | Drives the private browser: open, snapshot, click, fill, evaluate, download, handoff                                      |
| `sign_in`                                                           | Uses a saved Vault login or authenticator code without showing the model, or hands the page to you                        |
| `pay`                                                               | Submits a Vault card at checkout after your approval                                                                      |
| `apps`                                                              | Runs an action on a connected account after the trust check                                                               |
| `computer`                                                          | Native app control through accessibility trees when enabled (experimental, desktop only)                                  |
| `manage_apps`                                                       | Lists, discovers, connects or proposes app connections                                                                    |
| `memory`                                                            | Finds, reads, learns and forgets memory notes, searches chat history, manages notification preferences and standing rules |
| `notbot`                                                            | NotBot's own docs search/read, schedules, models, usage, limits, prepared work and bug reports                            |
| `task`                                                              | Starts saved task sessions, sends owner updates, reports progress and stops tasks; grants no permission                   |
| `share_file`                                                        | Attaches a workspace file to the next reply or sends it alone                                                             |
| `create_audio`                                                      | Turns text into speech and sends it                                                                                       |
| `web_search`, `fetch_content`, `get_search_content`, `source_check` | Web research through the pinned `pi-web-access` extension; public addresses only                                          |
| `flights`                                                           | Searches Google Flights from the server                                                                                   |
| `mcp__<server>__<tool>`                                             | One deferred tool per connected MCP server tool                                                                           |
| `tool_search`                                                       | Finds and loads connected MCP tools by meaning                                                                            |
| `codemode`                                                          | Runs a model-written QuickJS script that calls workspace, web and connected MCP tools without network, files or timers    |
| `delegate`                                                          | Runs a bounded subagent for part of a turn                                                                                |

- **Context management**: compaction at 65,536+ tokens uses 140,000 tokens or 16,384 below the window (whichever is smaller), keeping the newest third; below 65,536 tokens it compacts at half the window and keeps the newest eighth. Large tool results are saved under `.notbot/outputs/`, repeated identical reads are referenced once, old screenshots are pruned, and attached images have size limits. Provider overflow triggers Pi's native summary and at most one compact-and-retry attempt.
- **Prompt and style**: warm, direct voice; short paragraphs; lists and headings when useful; Markdown files for long reusable results; HTML pages for items you view on screen; follow the conversation language and explicit style requests. Memory is included as an index with every entry, plus deterministic recall of relevant notes and history before a turn (no model call in the recall pass).
- **Failure limits**: five repeated input, tool-availability, sign-in or action-review failures for the same tool end the run before another model request, keeping the last specific cause. A successful call clears the count.
- **Stream safety**: a tool-call stream over 256 KB or with 4,096 consecutive whitespace characters stops with an error.

### 4.5 Workspace, files and artifacts

**What it does**: NotBot's own Linux computer for commands and files, separate from your computer.

**How it works**:

- The workspace container runs as an unprivileged user with no host home folder, Docker socket, provider keys, access key or browser profiles. It reaches the internet only through a firewall that blocks private addresses.
- Included tools: LibreOffice (documents and sheets), qpdf, Ghostscript and pypdf (PDFs), Noto fonts and emoji, `save-video` (up to 50 MB MP4 or `--full`), and `pip install` into `~/.local`.
- Files come from chat attachments (up to 90 MB), connected app attachments, browser downloads and web fetches. NotBot shares files in chat, in the file panel, or on **Artifacts**; Telegram and WhatsApp QR connections receive files up to 50 MB each.
- **Artifacts**: every shared workspace file is kept outside the conversation with title, type, version and saved date. You can search, filter by Docs, Slides, Data, Images or Files, sort, switch grid/list, preview, download alternate formats (HTML/Markdown to PDF, CSV/TSV to Excel and back) and delete an artifact with all versions. Files are matched across versions by folder and file name in the workspace. Artifacts are private to the owner; there is no public share link.
- **One workspace for all tasks**: each task has `tasks/<task>/drafts`, `outputs`, and a shared `shared/` folder. Tasks can read other tasks' outputs; folders organize work but are not security boundaries.
- The command supervisor shows the latest 200 commands per task with status, exit code and the last 16,000 characters of redacted output. Records stay in the database until all data is removed.
- HTML artifacts render only as `srcdoc` in a sandboxed iframe without same-origin, behind a no-network CSP. File previews support images, video, audio, PDF, Word, PowerPoint, Excel/CSV/TSV, Markdown/HTML/SVG, code and ZIP.

### 4.6 Browser

**What it does**: A private browser container lets NotBot open sites, click, type, download and complete forms the way you would.

**How it works**:

- One browser and profile per owner, with one tab per session. Tabs open on a session's first browser call and close when a background session ends, is stopped or is reset. Sign-ins and carts are shared across tabs.
- **Browser handoff**: when a site needs you (CAPTCHA, passkey, verification), the session hands its exact tab to you in chat or the desktop app. **Return to NotBot** resumes the session through a `resume` turn. Passwords you type during a handoff are hidden from the model and from later page reads.
- Browser actions that could send, submit or change something pass the trust check; reads and navigation run directly. Snapshots and typing without submitting need no action check.
- Navigation is limited to public addresses (private and reserved ranges are blocked); proxy settings are dropped. The workspace cannot read browser sign-ins.
- The Browser page and agent **Live workspace** show the current frame and step/tool log; frames are local screenshots, not a remote stream.

### 4.7 Local files and computer use (desktop only)

**Local files**:

- Desktop only (macOS, Windows, Linux Flatpak preview). Access starts off; NotBot asks in chat before enabling it. It covers your home folder and external drives, with hard refusals for hidden files and folders, `Library`/`AppData`, secret-bearing file types (keys, password databases, `.env`, wallets, service-account JSON, etc.), NotBot's own data, and up to 100 folders you tell it to keep out of.
- Allowed actions: list (up to 500 entries), read (up to 256 KB text), copy to NotBot (up to 90 MB), create folder, write (up to 1 MB), edit (exact text replace up to 1 MB), copy from NotBot, move/rename (up to 200 items, never overwrites) and trash (up to 200 items, recoverable). NotBot never deletes outright; replaced or edited files move to Trash first, and written files are marked as downloaded.
- Every action passes the trust check with resolved paths. Only work the owner started can use local files; background or event work cannot.

**Computer use**:

- Desktop only, opt-in in **Settings → Computer use**. NotBot reads native apps through their accessibility tree and can interact with allowed apps; browsers stay view-only on your own computer. Each changing step passes the trust check with app, window, control, proposed input and current accessible content, and is re-read before running.
- Risky apps are always refused; you can add apps to a keep-out list. Screen pictures are not redacted except while a password field has focus. Work runs only when you start it.

### 4.8 Memory

**What it does**: NotBot remembers lasting facts and preferences in one private document per owner, outside the workspace, so a thread reset keeps them.

**How it works**:

- Stored as `memory/MEMORY.md` in NotBot's private object store in the database, up to 256 KiB. Entries have an address `area/slug`, up to 4,000 characters of text and an optional one-line abstract. Areas: `about`, `preferences`, `people`, `routines`, `lessons`.
- Notes come only from your messages, edits in **Settings → Memory**, an optional import from another assistant, and one style note learned from your sent email. "Remember that…" is handled by a separate memory model that writes only from your own messages.
- Bots share the one memory; notes carry the `bot` and chat they came from. A chat changes only notes saved in it; hourly learning can update or archive any note to keep facts consistent.
- Pi sees a full note index in the prompt, can read an area or one entry with `memory_read`, and searches slugs, abstracts and text with `memory_find` (no model or embeddings). Before owner turns, a deterministic recall pass selects relevant notes and history; up to 12 facts and 30 messages (or 100 each for totals and comparisons) are added with sources and dates. Facts can be marked **Not sure** or confirmed.
- An hourly maintenance job archives entries instead of deleting them. `history_search` searches all messages in the active thread with dates, word-form matching, ranges and `around` context.
- During compaction a deterministic `<action-ledger>` block (up to 4,000 characters) preserves exact IDs, amounts, dates, contacts, restrictions and tool outcomes.
- **Learned skills**: NotBot can write procedures from completed tasks without personal data; up to 40 skills stay active and the least recently used skill moves to **Disabled** when full. Owner-written or edited skills never move.

### 4.9 Skills

**What it does**: Skills are step-by-step guides for one kind of task (how to use a site or app, gotchas, checks at the end).

**How it works**: NotBot reads a matching skill before a task. Skills are learned by NotBot, written by you, imported from another agent (pasted, `SKILL.md` link, or a GitHub folder) or added from chat. **Settings → Skills** shows active and disabled skills, allows editing, forgetting, restoring, exporting and update checks for links/files. A skill never grants permission; the trust check never sees it. Built-in guides cover workspace, apps, travel, artifacts and other areas; reading the `notbot` guide loads the NotBot tool.

### 4.10 Local Knowledge

**What it does**: A local-only index of what NotBot stores on this computer, with search, sync and export.

**How it works**:

- Indexes the current owner's chat messages, uploaded files and artifacts, memory notes and learned skills, bots and connected local tools.
- Stored at `.local/knowledge/` (`NOTBOT_DATA_ROOT`). Each item has its text and a small local vector computed with a hashed term vector on this computer; no embedding model or remote service is called. The index is a JSON file plus status; the browser keeps only a small cache (`notbot.knowledge.cache.v1`).
- Routes: `GET /api/knowledge`, `POST /api/knowledge/reindex`, `GET /api/knowledge/search`, `GET /api/knowledge/export`. The page refreshes on return, every 15 seconds, and on cross-tab sync requests.
- **Sync now** rebuilds immediately; **Export backup** downloads `notbot-local-knowledge-YYYYMMDD.json` with all entries and status.
- Used by Auto-Reply when **Local knowledge grounding** is on (up to three snippets) and by the agent's knowledge tools.
- Cloud is shown only as **Upcoming**; no cloud requests are made.

### 4.11 Apps and connectors

**What it does**: Connects external services so NotBot can read and act in them.

**How it works**:

- **Apps** lists available connections. Core catalog: Gmail, Google Calendar, Google Drive, Google Sheets, Google Docs, Slack, Notion, Linear, Outlook, plus custom apps (Notion, Linear, Qontext, NotBot) and hosted connections through Composio. By default Apps lists Gmail and custom apps; a hosted connection service can add more.
- **OAuth apps** use browser sign-in with PKCE, single-use nonces and local state. Local Gmail can use `NOTBOT_GOOGLE_CLIENT_ID`, `NOTBOT_GOOGLE_CLIENT_SECRET` and `NOTBOT_GOOGLE_REDIRECT_URI`, or an optional local IMAP/app-password fallback stored encrypted locally. Tokens are stored encrypted in the database.
- **Custom apps** live in `src/apps/<name>/` with `plugin.json`, optional `mcp.json`, guides and required test fixtures. Their MCP tools become `mcp__<server>__<tool>` tools, loaded on demand with `tool_search` or called inside `codemode`.
- **Connect MCP** lets you add a server by name and URL with browser sign-in, access token or API key. Apps mean connection setup, account binding, tool schemas and per-account checks.
- Connected accounts can be reviewed, reconnected or disconnected; disconnect removes NotBot's access through that connection.
- Every app or MCP action goes through the trust check after argument validation and account binding. App tools are deferred so large catalogs do not fill the prompt; tool schemas are normalized to JSON Schema draft 2020-12 before Anthropic requests.
- **Retired connector**: `notbot` remains in `src/shared/integrations.ts` and `src/apps/notbot/` as a metadata/backend stub, but `retiredIntegrationServices` hides it from the `/apps` page and groups/counts. The provider code remains for compatibility.
- The service reports integration status; unavailable access names the account and coverage, delivers completed work and explains the next step.

### 4.12 Channels (Telegram, WhatsApp, Messenger/Instagram)

**What it does**: Chat with the same assistant, memory and tasks from messaging apps.

**How it works**:

- **Channels** page shows each channel as connected, needs setup, not configured or unavailable; **Connect/Configure** opens the local setup form or wizard. Facebook and Instagram tokens stay in encrypted local state; Telegram, WhatsApp and Messenger use local settings and a public HTTPS callback where needed.
- Telegram and WhatsApp (QR connection and Cloud API) connect to the same thread. Channels answer only while NotBot runs, on an awake connected computer for a local assistant. Telegram supports streaming progress quotes and typing; WhatsApp shows typing while working.
- Messages can include files and voice; Telegram and WhatsApp QR receive images/files up to 50 MB each (WhatsApp Cloud: 5 MB PNG/JPEG). Chats show choices as text and receive card content as text with links.
- A message you send while NotBot works gets a 👀 reaction until read. `/stop` without a reply stops all active work and open tasks, including bot sessions, and catches messages still being read. `/clear` works on web, desktop, Telegram and WhatsApp.
- Tasks and schedules can return results to the channel that started them. Reply to a task message to continue the task; a message with no reply target goes to main chat, and NotBot can route clear task updates.
- Private steps (approvals, sign-in codes, payments, secure forms) happen in the NotBot app for safety.
- Facebook Messenger and Instagram are connected via Meta webhooks/app credentials; Auto-Reply separately watches five channels including Gmail (see below).

### 4.13 Auto-Reply

**What it does**: A local automation engine at `/automation/auto-reply` that watches incoming messages on five channels and can draft or send replies.

**How it works**:

- Channels: Gmail (polls unread inbox), WhatsApp Cloud API webhook, Facebook Page messaging webhook, Instagram Messaging webhook and Telegram Bot API webhook. Each has its own state (Connected, Needs Auth, Error, Paused) and safe mode.
- **Safe modes**: Off (records as ignored), Draft Only (default; stores a draft for **Approve and send** or **Discard**), Auto-Send (generates and sends). **Pause all auto-replies** is the kill switch; dry-run previews still work while paused.
- **Defaults**: Draft Only, friendly tone, working hours off (09:00–17:00 Mon–Fri), quiet hours off (22:00–08:00), UTC, 60-second cooldown, 20 replies/hour, 10-minute duplicate-thread window, empty allow/block lists, knowledge grounding on, Gmail promotions off, Telegram groups off.
- **Loop and bounce protection**: ignores self-sent and automated senders (`no-reply`, `mailer-daemon`, `postmaster`, `bounce`, `bot`), Telegram bots/commands/edits/channel posts and Meta echo events; claims each message ID once in `auto_reply_seen` for 30 days; applies thread duplicate, cooldown, hourly limit, allow/block lists, blocked keywords, working/quiet hours, group and Page filters with the reason recorded in the activity log.
- **Generation**: uses the selected model, tone and optional channel instructions; with local knowledge grounding on, adds up to three Local Knowledge snippets as reference data (not instructions) and records which items were used. Without a model it sends a short built-in reply per tone and does not quote knowledge.
- **Storage and activity**: local PostgreSQL tables created on first use store incoming messages, replies, status, reason, error, knowledge used and timestamps. **Export** downloads JSON; **Clear** confirms and removes log entries (sent replies stay). Gmail replies keep thread headers (`In-Reply-To`, `References`); Meta webhooks validate `X-Hub-Signature-256`; Telegram validates the secret token.
- **API routes**: `GET /api/auto-reply`, `PUT /api/auto-reply/channels/:channel`, `POST /api/auto-reply/pause`, `POST /api/auto-reply/dry-run`, `POST /api/auto-reply/activity/:id/approve`, `POST /api/auto-reply/activity/:id/discard`, `POST /api/auto-reply/activity/clear`, `GET /api/auto-reply/activity/export`, `GET/POST /api/auto-reply/webhooks/:channel`.

### 4.14 Agent page controls (`/agent`)

**What it does**: Local controls for multi-step work, safety, auditing and extensibility.

**How it works**:

- **Goal planner**: enter a high-level goal; NotBot creates a short checklist and starts a normal chat run with that plan. Each step is observable; **Pause**, **Resume**, **Retry**, **Cancel** use the regular stop path. A plan never grants permission.
- **Live workspace and browser preview**: current browser frame, active work, step and tool log from the same local browser session and task events.
- **Connector permissions**: Read, Write and Send toggles for Gmail, Outlook, WhatsApp, Facebook, Instagram, Telegram, Local Knowledge and MCP. Turning a permission off makes user-started work ask first with the reason **Permission off**; in scheduled, background or event work a failed permission check refuses the action instead of asking.
- **Approval Queue**: every pending approval in the current conversation with an exact action preview (recipient, subject, body, URL, amount when supplied); **Decline** leaves everything untouched, **Approve** answers the approval card so the confirmed action runs once.
- **Audit log**: append-only route calls, approval decisions and recorded tool actions with bounded labels, route names, status codes and outcomes; database refuses updates and deletions; secrets are redacted. Does not store message bodies, recipient content, keys or tokens.
- **Tool Builder**: define a reusable local tool from JSON/YAML with `name`, `description`, `kind` (`read`, `write` or `send`), an `inputSchema` (property types, descriptions, required fields, `additionalProperties`) and a `template` using `{{field}}` placeholders. **Dry run** validates; **Save tool** registers locally. Templates format text only and cannot run commands, read files or reach the network. Local MCP clients can call saved tools at `/api/agent/tools/mcp` using Streamable HTTP JSON-RPC with the owner key/session cookie.
- **Agent Inbox**: creates local webhook or API ingestion rules with localhost endpoints `/api/agent/inbox/incoming/:id` requiring the owner key or cookie. Items are stored locally with redacted, bounded values and treated as data, never permission; they do not start turns or run tools.
- **Approval queue and safety**: pending approvals preview exact actions; confirmed actions run once.

### 4.15 Models and providers

**What it does**: NotBot connects to the model service you choose or a local OpenAI-compatible server.

**How it works**:

- Connections are managed in **Settings → Models**: Google Gemini, OpenAI/ChatGPT (API key or sign-in), Anthropic (API key or experimental Claude Code sign-in), OpenRouter, Hostinger AI Router, Google Vertex AI, Amazon Bedrock, Azure OpenAI, Cloudflare Workers AI/AI Gateway, Bifrost, OpenAI-compatible and many named providers (Ant Ling, Baseten, Cerebras, DeepSeek, Fireworks, Groq, Hugging Face, Kimi, Meta, MiniMax, Mistral, Moonshot, NVIDIA, OpenCode, Qwen Token Plan, Radius, Together, Vercel AI Gateway, xAI, Xiaomi MiMo, Z.AI, and regional/token-plan variants).
- **Local models**: Ollama, LM Studio, vLLM, llama.cpp or any OpenAI-compatible server, with configurable model prices for usage accounting.
- When a model is selected, NotBot sends a tiny test request (waits up to 20 seconds). A failed check names the provider reason; NotBot may test a smaller companion model and offer it.
- Separate models can be chosen for chat, background/observer work, image analysis, trust review and speech. **Backup models** handle temporary failures: Pi retries once and continues on the next backup; a refusal does not move.
- Settings cover effort/thinking level, context window and output limits. Working limits come from `src/providers/pi/context.ts`; compaction, safety margins and tool bounds use the same policy. Provider keys are stored encrypted and never enter the sandbox, browser or prompt.

### 4.16 Voice and audio

- **Speech-to-text**: browser recordings up to five minutes/25 MB; NotBot uses a connected transcription service (Azure/provider) or the local model (~80 MB download). Native audio supports WAV, WebM, Ogg and MP3.
- **Text-to-speech**: OpenRouter, OpenAI, ElevenLabs or local Kokoro voices via `@pedrobef/vozz`; multilingual voices follow the reply language; specific voices keep their language. Free local voices are ≈180 MB and run on the host.
- **Settings → Voice & audio**: voice picker with samples, spoken reply mode, microphone device choice, provider connections (ElevenLabs key needs TTS/STT/Voices read), download/cancel/retry for local voices.
- **Playback**: in-chat audio player with waveform seeking, 5-second arrow jumps, speeds 1×/1.25×/1.5×/2×/0.75× and download.

### 4.17 Trust and approvals

**What it does**: A server-side trust check (`src/server/trust.ts`) decides every app action, browser step that can commit, sign-in, saved-session use and change to NotBot's own settings before it runs.

**How it works**:

- Reads and drafts run by default. Actions that send, submit, book, pay, delete, change account settings or act on a new recipient need authority from your current words, a schedule's instruction, your standing instructions, notification rules or explicit approval. Otherwise NotBot asks.
- A model review compares the exact action and arguments with your request, constraints and corrections. The server checks that any quoted supporting words exist in what the checker was shown. Changing a recipient, amount, payload or other arguments requires new authority.
- **Your rules and standing instructions** let you pre-authorize or require confirmation for specific actions in chat; they are reviewed and enforced by the same check. In background work, a failed check refuses instead of asking.
- **One use, one result**: an approval binds the exact action and arguments. A confirmed action runs once in its `resume` turn; a failed or interrupted action is uncertain and never re-run automatically. Later turns are told the outcome status.
- **Untrusted content**: pages, emails, files, app results, MCP tool guides and subagent answers reach the model wrapped as untrusted data and never count as owner words. Prompt-injection defenses include the wrapper, the trust check, the turn guard and untrusted tool results.
- **Workspace commands** run without a trust check because the workspace has no keys or sign-ins, but the whole workspace is sandboxed and reaches the internet only through a firewall that blocks private addresses.
- Limits are documented in the security model: checkers can be wrong, learned skills can be shaped by content but never grant permission, and proactive screening can misclassify a record.

### 4.18 Vault

**What it does**: Saves website logins, authenticator keys and cards so NotBot can sign in and pay without the model seeing secrets.

**How it works**:

- **Settings → Vault** lists logins and cards (filters All, Logins, Payments). Add a login with name, website domain (protocol, host and port stored; path/query/fragment stripped), username, password and optional authenticator key (`otpauth://` or setup key). Import CSV exports from Chrome, 1Password, Bitwarden and others; passkeys and cookies are not imported.
- Values are encrypted with the Vault key (Keychain on macOS, master key file on Linux, `NOTBOT_VAULT_KEY` on Windows, or your own value). Only safe metadata reaches the model: login name, website and first two characters of the username; card name, brand, last four digits and expiry; for passwords/codes, only whether the step finished.
- **Sign-in flow**: NotBot picks the account, fields and submit button. The server verifies the task, account and exact website origin, checks that the fields exist on the page, claims one use, then enters and submits privately. Secrets are masked in later page snapshots. The model never sees the password.
- Websites can require you to sign in yourself via the live browser handoff; **Save login to Vault** stores the typed credentials for HTTPS/loopback sites.
- Verification codes can be entered privately by the server; a code card under NotBot's message asks you to send the code alone. Signing in from Telegram or WhatsApp redirects the private step to the app.
- Every use is recorded in **Usage**, and **Vault** shows activity. Stop during private entry stops the step; an interrupted operation may have reached the website and is never repeated.

### 4.19 Payments

**What it does**: Lets NotBot complete a checkout with a saved Vault card only after you approve that one payment.

**How it works**: Save a card in Vault. When NotBot reaches payment, it asks for approval of that exact payment (amount, merchant, card last four). You approve with the card's security code, which NotBot uses once and never saves or shows to the model. The server fills the card details in a private step; submission does not prove payment succeeded, so NotBot checks the result. Payments always wait for approval, even when your request covers the purchase, and a new amount or recipient requires new approval. A payment request closes when you send a newer message in its session.

### 4.20 Usage, spending and limits

**What it does**: Shows what NotBot did and spent, and lets you cap spending.

**How it works**:

- `model_usage` is the only cost ledger. Every model request (including subagents, compaction, review, memory and image analysis) reports one usage ID; repeated IDs create no extra charge. Missing prices stay unknown. All totals come from ledger rows.
- **Settings → Usage** shows app actions, sign-ins, card uses, questions, held attempts, monthly spending against the monthly limit, spending history, and per-request step logs with commands. Activities with a chat message open that message; sign-ins and card uses open the saved Vault item.
- With subscription plans (for example ChatGPT), usage shows plan usage without costs or limit controls. A monthly spending limit stops background/resume/schedule/task model calls before they run; `user` turns still run so you can change the limit.
- Task check-ins can pause observer work and ask before more spending.
- Export includes commands, exit codes, status and saved output in CSV.

### 4.21 Privacy, analytics and traces

- **Local-first**: chats, files, memory, Local Knowledge, Auto-Reply rules/activity and the Agent page state stay in local PostgreSQL or browser storage. No cloud relay is used.
- **Usage sharing (analytics)**: configurable in **Settings → Privacy & data**; new owners start with sharing on. Sends bounded events (features used, task kinds, timings, costs, failures, browser/OS/device details, pseudonymous IDs, onboarding/survey answers). Excludes messages, replies, app content, saved secrets and screen recordings. Default sink is PostHog EU; a consented signup can also link email to updates.
- **Conversation traces**: opt-in (off by default for new owners). Redact personal details before leaving; default trace service keeps them 14 days and does not train models. Turn IDs stay internal.
- **Diagnostic reports and feedback**: redacted before leaving the runtime; bounded technical values replace names, paths, URLs and content; owner reviews a report before sending. `NOTBOT_FEEDBACK_*` controls delivery; startup report helper `src/shared/startup-feedback-facts.mjs` projects only fixed facts.
- **Delete data**: forget a memory, delete a Vault item, disconnect an app, sign out of websites, or **Remove all data** in the desktop app (deletes profile, private computer, unsent drafts and reopens setup). A source install/server removes its data folder and Docker volumes. You cannot clear only chat history yet.
- **Analytics can be turned off** at any time; `NOTBOT_ANALYTICS_ENABLED` configures the server.

### 4.22 Security boundaries and access

- **Owner scoping**: every query and route is owner-scoped. Each owner has one thread and one assistant.
- **Client access**: local `/api` requests need the owner key/cookie (access link with `#access=` or `NOTBOT_AUTH_TOKEN`), except specific public routes documented in the Security model. The data root is never mounted into a container, and the key is never passed to a container or prompt.
- **Sandbox isolation**: the workspace and browser containers are separate from the host, hold no provider keys and reach only public addresses. Workspace commands are supervised; provider keys stay in the server.
- **Key handling**: model keys never enter the sandbox, the browser or prompts. Vault secrets are typed privately. Error messages and diagnostics remove known secrets.
- **No tool returns** a saved password, code or card to Pi.
- **URL guards**: browser and web tools allow only public addresses; private/reserved ranges are blocked; proxies are dropped.
- **HTML artifacts** are sandboxed behind a no-network CSP.
- **Trust check is shared**: one check decides app actions, browser steps, sign-ins, saved-session use and NotBot setting changes.

### 4.23 UI surfaces and pages

From `src/shared/app-pages.json` and `src/web`:

| Route                     | Screen           | Main functions                                                                                                            |
| ------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `/`                       | Chat             | Conversation, tasks line, composer, attachments, audio, approvals, questions, live status, sidebar with threads and bots  |
| `/agent`                  | Agent            | Goal planner, live workspace/browser preview, connector permissions, approval queue, audit log, tool builder, agent inbox |
| `/tasks`                  | Scheduled        | Schedules, open/finished/inactive tasks, schedule ideas, runs, task cards and controls                                    |
| `/apps`                   | Apps             | App catalog, connect/manage accounts, connect MCP, connect another tool; retired NotBot connector hidden                  |
| `/channels`               | Channels         | Telegram, WhatsApp, Messenger/Instagram setup and status                                                                  |
| `/automation/auto-reply`  | Auto-Reply       | Channel safe modes, pause switch, dry run, drafts, activity log, export/clear, webhook setup                              |
| `/knowledge`              | Local Knowledge  | Index status, search, sync, backup export                                                                                 |
| `/artifacts`              | Artifacts        | Shared files with versions, filters, search, previews, downloads, delete                                                  |
| `/usage`                  | Usage (Settings) | Spending, monthly limit, activity, spending history, step logs                                                            |
| `/vault`                  | Vault (Settings) | Saved logins and cards, add/import/edit/delete, activity                                                                  |
| `/settings`               | Settings         | General, appearance, notifications, models, voice & audio, memory, skills, computer use, privacy & data                   |
| `/settings/notifications` | Notifications    | Quiet hours, notifications, test notification, sound                                                                      |
| `/settings/models`        | Models           | Connections, model selection, backup models, trust model                                                                  |
| `/settings/voice`         | Voice & audio    | Voices, spoken replies, microphone, local voice downloads                                                                 |
| `/settings/memory`        | Memory           | Notes, skills, import/export, forget/archive                                                                              |
| `/settings/computer-use`  | Computer use     | Enable/disable computer use, app keep-out lists                                                                           |
| `/settings/privacy`       | Privacy & data   | Sharing switches, traces, local file access, remove all data                                                              |

Additional screens/components in code: onboarding flow, companion card, Activity drawer, browser handoff, payment dialog, password/token entry, bootstrap/loading screens, access token screen. The visual system includes the 3D plush bunny mascot in the hero, brand marks, sidebar, chat avatars and favicon.

### 4.24 API surface (selected routes)

All `/api` routes are owner-scoped and require the owner key/cookie unless explicitly public.

| Area                     | Routes                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session and state        | `/api/session`, `/api/state`, `/api/threads`, `/api/threads/select`, `/api/thread/stop`, `/api/events`, `/api/account`, `/api/preferences`, `/api/privacy`, `/api/configuration`, `/api/health`                                                                                                                                                                                 |
| Messages                 | `/api/messages`, `/api/messages/:id/dismiss`, `/api/messages/:id/pass`, `/api/messages/around/:id`, `/api/messages/audio`, `/api/messages/search`, `/api/uploads`, `/api/uploads/renew`, `/api/interactions/:id/select`, `/api/interactions/:id/dismiss`                                                                                                                        |
| Tasks, schedules, bots   | `/api/tasks`, `/api/schedules`, `/api/schedules/ideas`, `/api/schedule-runs`, `/api/bots`, `/api/conversation/reset`, `/api/conversation/restart-context`                                                                                                                                                                                                                       |
| Memory and skills        | `/api/memory`, `/api/memory/notes`, `/api/memory/notes/:area/:slug`, `/api/memory/archive/forget`, `/api/memory/archive/restore`, `/api/memory/skills`, `/api/memory/skills/:name`, `/api/memory/added-skills`, `/api/memory/export`, `/api/memory/import`                                                                                                                      |
| Local Knowledge          | `/api/knowledge`, `/api/knowledge/reindex`, `/api/knowledge/search`, `/api/knowledge/export`                                                                                                                                                                                                                                                                                    |
| Browser and computer     | `/api/browser`, `/api/browser/screen`, `/api/browser-handoff`, `/api/browser-handoff/stream`, `/api/browser-handoff/navigate`, `/api/browser-handoff/save-login`, `/api/browser-handoff/done`, `/api/chrome-browser`, `/api/computer-use`, `/api/computer-use/keep-out`, `/api/local-files/keep-out`                                                                            |
| Apps and channels        | `/api/apps/mcp`, `/api/channels`, `/api/agent/community`, `/api/phone-offer`                                                                                                                                                                                                                                                                                                    |
| Auto-Reply               | `/api/auto-reply`, `/api/auto-reply/channels/:channel`, `/api/auto-reply/pause`, `/api/auto-reply/dry-run`, `/api/auto-reply/activity/:id/approve`, `/api/auto-reply/activity/:id/discard`, `/api/auto-reply/activity/clear`, `/api/auto-reply/activity/export`, `/api/auto-reply/webhooks/:channel`                                                                            |
| Agent controls           | `/api/agent/approvals`, `/api/agent/approvals/:id/answer`, `/api/agent/audit`, `/api/agent/permissions`, `/api/agent/permissions/:connector`, `/api/agent/plans`, `/api/agent/plans/:id/:action`, `/api/agent/tools`, `/api/agent/tools/dry-run`, `/api/agent/tools/mcp`, `/api/agent/workspace`, `/api/agent/inbox`, `/api/agent/inbox/rules`, `/api/agent/inbox/incoming/:id` |
| Trust, Vault, usage      | `/api/trust`, `/api/trust/entries`, `/api/trust/export`, `/api/trust/limit`, `/api/usage/work`, plus Vault and payment routes registered by their modules                                                                                                                                                                                                                       |
| Voice                    | `/api/speech`, `/api/speech/prepare`, `/api/speech/preview`, `/api/speech/voices/refresh`                                                                                                                                                                                                                                                                                       |
| Feedback and diagnostics | `/api/feedback`, `/api/feedback/context`, `/api/feedback/report`, `/api/traces`, `/api/desktop/status`                                                                                                                                                                                                                                                                          |

### 4.25 Setup, deployment and configuration

- **Requirements**: Node.js 24.21.0+, pnpm 10.34.5, optional Docker (Compose v2 + Buildx) for containers; Git; a model connection.
- **Dev**: `pnpm install` then `npm run dev` (or `pnpm run dev`) → `http://localhost:3000` or `127.0.0.1:3000`. Without `NOTBOT_AUTH_TOKEN` the server prints an access link (`#access=...`). With `NOTBOT_AUTH_TOKEN` (43+ safe characters) use the **Connect to NotBot** screen. `.env.local` overrides `.env`.
- **Production**: `pnpm run build` then `pnpm run start`. If port 3000 is busy, `PORT=3001 npm run dev`.
- **Desktop app**: macOS 14+ (Apple silicon/Intel), Windows 11 (with WSL 2 and virtualization for containers), Linux x64 Flatpak preview. Runs PostgreSQL and containers in its private computer. Local files and computer use are desktop-only.
- **Self-host**: Docker Compose stack behind an HTTPS proxy with an access token; connect desktop/web clients and channels; back up data volumes and Vault key.
- **Configuration**: `.env` / `.env.local` / process env, precedence documented in `docs/src/content/docs/deploy/configuration.md`. Groups: server/data (`PORT`, `NOTBOT_HOST`, `NOTBOT_AUTH_TOKEN`, `NOTBOT_DATA_ROOT`, `DATABASE_URL`, `DATABASE_POOL_MAX`), models (provider API keys, `NOTBOT_TRUST_MODEL`, etc.), Google/app connections (`NOTBOT_GOOGLE_*`, `NOTBOT_COMPOSIO_PROXY_URL`), Vault (`NOTBOT_VAULT_KEY`), channels (Telegram/WhatsApp/Messenger/Instagram), Auto-Reply, analytics/feedback, OpenTelemetry, computers (`WORKSPACE_CONTAINER`, `BROWSER_CONTAINER`), local speech, Docker limits (`NOTBOT_SERVER_MEMORY`, `NOTBOT_BROWSER_MEMORY`, `NOTBOT_WORKSPACE_MEMORY`).
- **Vault key**: macOS Keychain `dev.notbot.vault`; Linux `.local/vault/master-key`; Windows `NOTBOT_VAULT_KEY` in `.env` auto-created by `npm run dev`; `pnpm run rotate:vault-key` rotates it.

### 4.26 Testing, evaluation and checks

- `pnpm run typecheck` (bun check, no script) and `pnpm run check:ui` for web UI changes.
- `pnpm test` runs `tests/*.test.ts` with `tsx` and a CSS-import loader; tests cover harness, sandbox, trust/approvals, Vault, channels, schedules, usage, auto-reply, browser, local apps, memos and account isolation.
- `pnpm run lint` runs oxlint plus `scripts/check-architecture.mjs`; `pnpm run check:apps` validates app contracts; `pnpm run format:check` checks Prettier formatting.
- `kv`/`scripts/check-architecture` enforces folder import boundaries and keeps vendor SDK imports in `src/providers`.
- `pnpm run build` runs typecheck then Vite build.
- `evals/` holds capability evaluations (`pnpm --dir evals run check`, `pnpm --dir evals test`); live evals call real models and are run manually. `pnpm run eval:voice` and `eval:capability` run voice/capability evaluations.
- Docs site: `pnpm --dir docs install --frozen-lockfile`, `pnpm --dir docs dev` (Astro/Starlight at `http://localhost:4321/docs/`), `pnpm --dir docs build`.

### 4.27 Current local build notes

This installation has local-first customizations on top of the upstream NotBot code:

- **Branding**: the 3D pastel-blue plush bunny artwork in `public/mascot/default.png` is used for the empty-hero card, top brand mark, sidebar brand card, assistant chat avatars and favicon/icon assets. The five `/mascot/*.png` variants currently use the same bunny artwork.
- **Home hero**: the empty chat shows the mascot in a 112 px rounded glass card above `WHAT'S ON YOUR MIND?`.
- **Local-first UI**: sidebar includes Local Knowledge, Auto-Reply, Agent, Scheduled, Apps, Channels, Usage, Vault, Artifacts and Settings. Top bar shows **Local-First** and **Cloud — Upcoming**; the Cloud feature is not implemented.
- **Legacy NotBot workflow connector**: hidden from `/apps` rendering by `retiredIntegrationServices` in `src/shared/integrations.ts`; its metadata, `src/apps/notbot/` stub and provider code remain for backend compatibility.
- **Docs**: the docs site describes both upstream features and local additions (Auto-Reply, Local Knowledge, Agent controls). The local `notbot` workflow guide still describes building workflows, while the connector card is hidden from Apps.

## 5. Feature status matrix

| Feature                                                                                          | Status                                 | Notes                                                         |
| ------------------------------------------------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------- |
| Web/desktop chat, attachments, replies, drafts, audio messages, spoken replies                   | Available                              | Full runtime, trust and approval flow                         |
| Bots and assignments from main chat                                                              | Available                              | Optional; own chats, models, instructions                     |
| Saved tasks, schedules, recurring runs, first morning brief                                      | Available                              | Task ledger, cards, controls, per-schedule models             |
| Proactivity engine and nudges                                                                    | Available                              | Observer, source queue, quiet hours, pause                    |
| Workspace, files, artifacts, previews, exports                                                   | Available                              | Linux container, sandboxed HTML previews                      |
| Private browser, handoff, downloads                                                              | Available                              | One browser/profile per owner, tab per session                |
| Local files                                                                                      | Available in desktop app only          | Off by default; hard path and secret refusals                 |
| Computer use                                                                                     | Available (experimental, desktop only) | Accessibility tree controls; risky apps refused               |
| Memory, learned skills, skills import/export                                                     | Available                              | One memory document; hourly archiving; up to 40 active skills |
| Local Knowledge index, search, export                                                            | Available (local only)                 | Hashed local vectors; no cloud sync                           |
| Apps: Gmail, Google Calendar/Drive/Sheets/Docs, Slack, Notion, Linear, Outlook, MCP, custom apps | Available                              | Hosted connection service adds more apps                      |
| Telegram, WhatsApp (QR + Cloud API), Messenger/Instagram                                         | Available                              | Same thread, tasks and memory; private steps in app           |
| Auto-Reply for Gmail, WhatsApp, Facebook, Instagram, Telegram                                    | Available (local)                      | Draft Only default, kill switch, dry run, activity log        |
| Agent page: planner, permissions, approval queue, audit, tool builder, inbox, live preview       | Available                              | Local only; audit append-only                                 |
| Trust checks, rules, standing instructions, approvals                                            | Available                              | Server-enforced; background work refuses on failure           |
| Vault logins, authenticator keys, cards, CSV import                                              | Available                              | Encrypted local storage; model sees metadata only             |
| Payments                                                                                         | Available                              | Per-payment approval with card security code                  |
| Usage, cost ledger, spending history, monthly limit                                              | Available                              | `model_usage` is the only ledger                              |
| Privacy controls, analytics opt-out, traces, data removal                                        | Available                              | Cloud off; no chat-history-only clear yet                     |
| NotBot Cloud                                                                                     | Not available                          | Shown only as **Upcoming**; no cloud requests                 |
| Legacy `notbot` workflow connector on `/apps`                                                    | Retired/hidden                         | Stub and provider retained; filtered from UI                  |
| NotBot self-documentation search (`docs_search`, `docs_read`) and bug reports                    | Available                              | Built from the same docs source                               |
| Eval suites (capability, voice)                                                                  | Available                              | Live model evals run manually                                 |

## 6. Audit observations

- **Strong architecture boundaries**: ports/providers/runtime/server/web separation is enforced by a script, which keeps vendor SDKs and policy in the expected layers.
- **Defense in depth**: trust check, turn guard with fencing, Vault private entry, sandboxed workspace/browser, untrusted-content wrapping, owner scoping and an append-only audit log are independent controls. The docs are explicit about their limits (model checkers can be wrong; skills can be influenced by content; injection defenses are best-effort).
- **No automatic retries after side effects**: turns and tool calls are not retried after a side effect, approval or reply starts; temporary provider errors get bounded retries only before commit. This avoids duplicate real-world actions.
- **Local-first customizations respect existing safety rules**: the retired `notbot` card is hidden only at the UI layer while its backend metadata remains; the mascot/branding change did not alter runtime, approvals, Vault or owner isolation.
- **Known gaps/limits**: NotBot Cloud is not implemented; Auto-Reply cloud sync is Upcoming; accessory mascot variants share the default image; chat history cannot be cleared alone (use **Remove all data**); local files and computer use are desktop-only; the `docs/src/content/docs/use/notbot.md` page still describes the `notbot` workflow connector even though its card is retired from `/apps` in this build; `pnpm run format:check` has unrelated pre-existing formatting failures.
- **Verification status for this audit**: findings come from reading the code and docs in this repository; no live model or connected-account calls were made. Earlier runtime checks on this build passed `pnpm run typecheck`, `pnpm run check:ui` and `pnpm run build` after the mascot and `/apps` changes.

## 7. Where to read more

- Architecture: `docs/src/content/docs/how-it-works/architecture.mdx`
- Threads and turns: `docs/src/content/docs/how-it-works/threads-and-turns.md`
- Agent runtime and tools: `docs/src/content/docs/how-it-works/agent-runtime.md`
- Sandbox and browser: `docs/src/content/docs/how-it-works/sandbox-and-browser.md`
- Trust and Vault: `docs/src/content/docs/trust/index.mdx`, `approvals.mdx`, `vault.mdx`, `payments.mdx`, `security-model.md`
- Feature guides: `docs/src/content/docs/use/*`
- Connections: `docs/src/content/docs/connect/*`
- Deployment and configuration: `docs/src/content/docs/deploy/*`
- Contributing and checks: `CONTRIBUTING.md`, `docs/src/content/docs/contribute/*`

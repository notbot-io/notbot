---
title: Your data and privacy
description: What NotBot shares with notbot, with an example, where your data lives, and how to delete it.
sidebar:
  order: 11
---

NotBot keeps your data on your computer, or on your server if you self-host. This page shows what NotBot sends to notbot and other services, and how to delete your data.

## At a glance

- **Usage sharing starts on for new owners.** Existing owners keep their saved choice. It sends feature use, task types, failures, fixed **About you** choices and survey answers to notbot. Survey answers are sent as entered and may contain personal details. Browser details, screen sizes, and analytics session and window IDs are included. Chat messages, saved memory, screen recordings and session replays stay out of usage data. Your email needs separate consent to updates. You can turn sharing off in **Settings → Privacy & data**.
- **Conversation traces start off for new owners.** Existing owners keep their saved choice. If you turn them on with notbot's default trace service, the NotBot team can review your conversations and app results. A custom trace service sends them to its operator. NotBot removes personal details it recognizes before sending them. Traces can still identify you. notbot's default trace service keeps them for 14 days and never uses them to train AI models. Custom trace services use their operator's storage and retention rules. See [what each switch shares](#what-each-switch-shares).
- **Connected services process content.** Your model services receive the conversation and what NotBot reads for your work. By default, app connections run locally: NotBot sends them directly to the app provider, such as Google for Gmail, and stores tokens encrypted on your server. If an operator sets `NOTBOT_COMPOSIO_PROXY_URL`, app calls instead pass through that connection service and Composio. Connecting an account grants access; the [trust check](/trust/approvals/) controls each app action.
- **Hosted connections are opt-in.** If an operator sets `NOTBOT_COMPOSIO_PROXY_URL` to a connection service that uses Composio Enterprise with ZDR enabled, covered calls keep request arguments, response data and error text out of execution logs. Composio still processes the call and keeps metadata. Tool search queries, files and trigger events have separate rules. See [Composio Zero Data Retention](#composio-zero-data-retention) for details.
- **Storage location depends on the service.** notbot's default services store usage data and traces in the EU. With usage sharing on and your consent to updates, notbot's default services link your email address and consent record to usage data in EU PostHog. The default signup service also sends the address and signup data to Customer.io in the US. The signup also includes fixed **About you** choices only if you shared them successfully. A failed signup can leave data in either service. Other services use their own storage and retention rules. Turning a switch off stops new sends for that setting. A send already in progress can finish. [Request deletion](#what-each-switch-shares) for data sent to notbot. For data sent to a custom trace service, contact its operator.
- **Saved passwords and cards are in Vault.** They are encrypted on the computer or server that runs NotBot. NotBot can fill secret values on a website for a sign-in or payment you allow. Saved logins fill only on their saved origin, or the matching root or `www` host with the same protocol and port. See [website matching](/trust/vault/#website-matching). Tools that fill saved values do not return them to the model. Private content visible in screenshots can still reach your model services. See [how Vault stores secrets](/trust/vault/#how-vault-stores-secrets).

## What NotBot shares with notbot

NotBot can share two kinds of data with the NotBot team at notbot. Both help the team find where NotBot gets stuck.

- **Usage data** is on by default. It records the screens and features you use, and your onboarding and survey answers. Onboarding answers are your fixed About you choices, never what you type under **Something else**. They also appear on a PostHog profile tied to a pseudonymous analytics ID so the team can filter events by those answers. It excludes your messages to NotBot and NotBot's replies. If you give your email in onboarding and tick its consent box, it is linked to the same profile.
- **Conversation traces** are off by default. They include the conversation, with personal details removed on your computer first.

### Example: one request

Say your name is Marta Puig, and you send NotBot this message:

> Reply to Jordi's email about invoice 2026-114. Say I paid it today and he can call me on 612 345 678.

NotBot reads Jordi's email in Gmail and sends your reply. Here's what notbot receives.

**Usage data** is a list of events with counts, timings, and costs. No event contains your message, Jordi's email, or the reply:

```text title="Usage data (shortened)"
turn_started      channel: web, work_type: immediate, owner_requested: true
tool_used         tool: apps, outcome: succeeded, duration_ms: 1840
service_used      app: gmail, connection_method: managed_app, outcome: succeeded
model_used        provider: anthropic, model: claude-sonnet-5-5,
                  input_tokens: 5210, output_tokens: 180, cost_usd: 0.02
turn_completed    outcome: succeeded, duration_ms: 9800
task_classified   task_type: communication
```

Each event also carries a pseudonymous analytics ID. NotBot includes its release version or source revision when available. The task label comes from a small model on your own model connection. Only the label, here `communication`, reaches notbot. When you submit About you while sharing usage, NotBot stores its fixed choices on a PostHog person profile under that analytics ID. The team can filter later events by those choices and use PostHog's current person properties to filter earlier events. If you give your email in onboarding and tick its consent box, the address joins that profile.

**A conversation trace** includes the conversation. NotBot replaces the personal details it recognizes before the trace leaves your computer. This is the scrubber's real output for this request:

```text title="Conversation trace"
You:    Reply to Jordi's email about invoice 2026-114. Say I paid it today
        and he can call me on [phone].

Gmail:  From: [name] <[email]>
        Hi [owner], invoice 2026-114 is still open. Please pay to [iban].

NotBot:    Sends to [email]:
        Hi Jordi, I paid invoice 2026-114 today. Call me on [phone] if
        anything is missing. [owner]
```

The trace also includes NotBot's instructions, the model name, token counts, cost, and fixed error classes. For a saved chat, task, or background session, its pseudonymous conversation ID stays the same across idle gaps, days, and restarts. This ID links traces from that saved session over time. NotBot keeps its private hashing key in the runtime profile. If that key cannot load, NotBot uses a temporary key and conversation IDs change on restart. Work without a saved session gets a new auxiliary ID for each job.

Traces carry the same analytics ID as usage analytics, even when usage sharing is off. This ID stays the same across conversations, days, and restarts. It links traces from the same runtime profile. This ID can link traces to earlier usage data, About you choices, and an email submitted for updates. Server usage events and traces also share pseudonymous conversation and work IDs. One work ID is a request, schedule fire, background batch, or continuation, not a user-message count.

"Jordi" is still there. NotBot spots details by their shape, such as email addresses, phone numbers, and bank accounts. It also knows your name from your connected accounts. It can't spot every name in a sentence, so traces are pseudonymised, not anonymous.

### What each switch shares

|            | Usage data                                                                                                                                                                                                                                                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default    | On                                                                                                                                                                                                                                                                                                                                                                            |
| Includes   | Screens and features you use, kinds of tasks, timings, costs, failures, basic device details such as browser, OS and OS version, device type, screen and viewport size, and client library (native desktop events send the same bounded OS, device-type and library fields), pseudonymous session, window, conversation, and turn IDs, and your onboarding and survey answers |
| Excludes   | Your messages to NotBot, NotBot's replies, what NotBot reads, saved passwords and cards, and screen recordings or session replays. Survey answers may contain personal details because NotBot sends them as typed                                                                                                                                                             |
| Your email | If you submit it in onboarding with consent to updates and usage sharing on, it is linked to your usage data. Unsubscribe via the link in each email. To unlink or delete it, write to privacy@notbot.local.                                                                                                                                                                  |
| Stored in  | notbot's PostHog project in the EU. A consented signup also sends the email address and any successfully shared fixed About you choices to notbot's Customer.io Labs workspace in the US.                                                                                                                                                                                     |
| Switch     | **Share usage data**                                                                                                                                                                                                                                                                                                                                                          |
| Details    | [Analytics](/deploy/analytics/)                                                                                                                                                                                                                                                                                                                                               |

|           | Conversation traces                                                                                                                                                                                        |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default   | Off                                                                                                                                                                                                        |
| Includes  | Your conversations with NotBot, including what it reads and does, minus recognized personal details; the analytics ID and pseudonymous conversation and turn IDs                                           |
| Redaction | NotBot masks known secret values of at least eight characters, known secret formats and recognized personal details. Short secrets and other private content, including account or device IDs, can remain. |
| Stored in | notbot's LangSmith project in the EU for 14 days. Never used to train AI models.                                                                                                                           |
| Switch    | **Share conversation traces**                                                                                                                                                                              |
| Details   | [Conversation traces](/trust/conversation-traces/)                                                                                                                                                         |

NotBot replaces turn and run IDs in traces with keyed hashes. Repeated hashes can link traces within the same runtime and UTC day. Other content can also identify you. See [trace privacy limits](/trust/conversation-traces/#how-traces-are-pseudonymised).

Both switches are in **Settings → Privacy & data**. Turning one off stops subsequent sends, though a send already in flight may finish. It does not delete data already sent, including About you answers and a consented email. To request deletion, copy your **Analytics ID** from **Settings → Privacy & data** and include it when you write to privacy@notbot.local (and your email, if used). If the desktop app is connected to a remote server, also include your Desktop Analytics ID from **NotBot → Copy Desktop Analytics ID** in the menu bar. Copy your local Analytics ID before running **Remove all data**, which erases it (the confirmation dialog also lets you copy it). A server operator can turn either switch off for everyone.

On a fresh packaged desktop profile, the default-on usage setting can send the first native setup-window open before you reach this switch. Turning sharing off later stops new sends but cannot recall that opening event.

Select **How NotBot uses your data** next to the **Privacy & data** heading to see this summary in NotBot.

## Where your data lives

|                 | Desktop app                                                                                                                                                                                                                  | Source install                     | Self-hosted server                 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------- |
| Runs on         | A private virtual machine on your computer                                                                                                                                                                                   | Docker containers on your computer | Your server                        |
| Data folder     | Mac: `~/Library/Application Support/notbot/` and `~/.notbot-desktop/`. Windows: `%APPDATA%\notbot\` and the `notbot-` WSL distribution. Linux Flatpak: `~/.var/app/io.notbot.NotBot/config/notbot/` and `~/.notbot-desktop/` | `.local/` and Docker volumes       | Docker volumes and its `.env` file |
| Who can read it | You                                                                                                                                                                                                                          | You                                | Anyone who administers the server  |

For what NotBot stores and for how long, see the [Security review guide](/trust/security-review/#what-notbot-stores).

## What NotBot sends to other services

| Service                            | What it receives                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your model services                | Your conversation, what NotBot reads for you, including app windows it reads with [computer use](/connect/computer-use/), and screenshots, including pictures of app windows. To write and check a confirmation question, the action NotBot proposes, its arguments, target details (for computer use, the app, window and control labels and current accessible window content), task or schedule context, your recent messages for their language, and for a browser step the page's visible text. Image reading and [trust checks](/connect/models/#decision-checks) can use another service you connected. |
| Decision services, if you add them | Each action NotBot checks, with your messages and rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The apps you connect               | The actions NotBot runs in them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| App providers (for example Google) | Local app connections and the actions NotBot sends. A [hosted connection service and Composio](/deploy/configuration/#apps-and-local-connections) receive them only when an operator sets `NOTBOT_COMPOSIO_PROXY_URL`.                                                                                                                                                                                                                                                                                                                                                                                         |
| Telegram and WhatsApp              | The messages in those chats                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Websites                           | What NotBot browses, fills in, or submits. NotBot also fetches the icons of your apps and logins.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Search provider                    | Built-in web searches. Exa is the default. A selected ChatGPT plan can use OpenAI search instead. Server search settings can select another service.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Google Flights                     | Flight searches: airports, dates, traveller counts, cabin, stop limit, currency and language. The NotBot server sends them from your network, without a Google account.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Your voice service                 | [Voice messages](/use/channels/#files-and-voice-messages) you send, and the text of voice replies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| notbot                             | Desktop update checks, which show your IP address, app version, and platform. Usage data, traces, and feedback, if you allow them. A consented onboarding email and fixed About you choices pass through an internal notbot workflow while usage sharing is on.                                                                                                                                                                                                                                                                                                                                                |
| Customer.io                        | An unverified onboarding email signup, the checkbox claim and receipt time, and fixed About you choices. notbot uses its Labs workspace in the US. Typed **Something else** answers do not go there.                                                                                                                                                                                                                                                                                                                                                                                                           |

Model keys NotBot saves are encrypted at rest. Keys you set in a shell or `.env` file use that configuration's storage protections. NotBot does not add model keys to prompts, its workspace or its browser.

### Composio Zero Data Retention

**This section applies only when an operator opts in to a hosted connection service with `NOTBOT_COMPOSIO_PROXY_URL`.** NotBot does not route app connections through a hosted service by default. When an operator uses a service with Composio Enterprise and Zero Data Retention (ZDR) enabled, covered calls—including calls through Composio Managed OAuth apps—keep request arguments, response data, and error text out of execution logs. It still stores call metadata, such as the tool name, time, and status. It also stores the access tokens needed to keep your apps connected.

ZDR covers eligible tool calls and proxy requests. Files, trigger events, and tool-search queries have separate retention rules. Composio removes staged upload and download files after 24 hours. NotBot disables Composio's session sandbox and keeps Instant Tools off on its Composio project. Model services, destination apps, and NotBot's local data follow their own rules.

ZDR applies to new covered calls and does not delete older logs written before Enterprise ZDR coverage took effect (which Composio retains for up to a year under its standard policy). See [Composio's ZDR coverage](https://docs.composio.dev/docs/security/zero-data-retention) for the full scope.

The default connection service's policy applies to desktop and self-hosted NotBot. ZDR coverage follows that service's project and plan, not where NotBot runs. A custom connection service has its own settings. Ask its operator to confirm the current coverage.

ZDR does not limit the permissions you grant to an app. NotBot's [trust check](/trust/approvals/) checks each app action against your words. If you use another connection service, its operator controls the Composio project and retention settings.

For the other controls, see [How NotBot protects app connections](/connect/apps/#how-notbot-protects-app-connections).

## Built-in web search and retention

NotBot runs built-in web search through its Pi web extension in the NotBot server, outside the workspace. With the default search configuration, it uses Exa. A selected ChatGPT plan can use OpenAI search instead. A server operator can configure another supported search provider.

The search provider receives the query and search options. Without an Exa key, the extension uses Exa's public MCP service. With an Exa key, it uses the Exa API. Fetching a result page also contacts that website. These web requests do not pass through NotBot's managed app connection service or Composio.

Search data can be kept in several places:

| Place                        | What can be kept                                                                        | Retention                                                                                                                                               |
| ---------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your NotBot runtime          | Search queries and results in saved session transcripts and turn logs                   | No automatic expiry. See [local storage](/trust/security-review/#what-notbot-stores).                                                                   |
| Local page cache             | Fetched page content                                                                    | One-hour cache validity. Cleanup runs when the extension uses the cache, so expired files can remain until then. Saved session and turn records remain. |
| Usage analytics              | Tool names, timings and bounded technical values                                        | Query text and results stay out. See [Analytics](/deploy/analytics/).                                                                                   |
| Conversation traces, when on | Queries and results included in model requests and replies, after best-effort redaction | The default trace service keeps traces for 14 days. Custom services set their own rules.                                                                |
| Search provider and websites | Queries, search options, requests and returned content                                  | Their own terms apply. Composio ZDR does not cover them.                                                                                                |

Exa offers [Zero Data Retention](https://exa.ai/docs/admin/security/zero-data-retention) on Enterprise plans, enabled per team. NotBot does not enable or verify Exa ZDR. Use of Exa's public MCP service does not establish that your searches have ZDR coverage. NotBot does not promise a fixed storage period or region for that service. For an Exa API key or another search provider, check the account's current agreement and settings.

These rules apply to desktop and self-hosted NotBot. Self-hosting keeps NotBot's local records on your server; it does not make outside search requests local.

## Feedback

A report sent with **Report bug** goes to the recipient the dialog names, which is the NotBot team at notbot by default. It includes a diagnostic report unless you untick it. The report can include recent messages and tool results, with known secrets and recognized personal details masked. It also includes technical details about your setup: operating system version, memory, time zone, the selected model, settings such as quiet hours and spending limits, recent failures, and the desktop startup and update log. Select **Review** to check it before you send. On desktop, the draft also includes a screenshot of the NotBot window, which you can remove.

A bug report NotBot drafts in chat sends NotBot's written summary as you see it, without masking, plus the app version and platform. From the card in NotBot it also sends the diagnostic report unless you untick it, and you can review it first. A reply in Telegram or WhatsApp sends the summary and those technical details, without the diagnostic report. Nothing goes until you select **Send report** or reply to send it.

Your NotBot runtime redacts the report before it goes to the recipient the dialog names. It masks the names, addresses, account identifiers, file paths and links it recognizes, and keeps technical values such as versions, error types and status codes. Redaction can miss personal details, so review the report before you send it.

NotBot checks the original text and field names before it masks them. It omits encoded or structured text when it cannot keep that text safe.

See [Report contents and limits](/deploy/troubleshooting/#report-contents-and-limits).

## Email updates

The last onboarding step lets you leave your email address for updates about NotBot and other notbot products. Its consent checkbox starts unchecked. Ticking it means you agree that notbot GmbH links your email to your NotBot usage data and emails you about NotBot and other notbot products, including invitations to research. A line under the box says how to unsubscribe and how to unlink your email from your usage data.

NotBot sends the address only when you enter it, tick that box, and select **Start chatting**, or **Continue** in the desktop app, while **Share usage data** is on and the contact workflow is configured. It stores the address as the `email` property on this installation's PostHog person profile, with the consent flag, time, version, exact checkbox wording, and privacy policy link. An internal notbot workflow creates or updates an unverified Customer.io Labs profile with the address, consent flag, receipt time, version, exact checkbox wording, and privacy policy link. Customer.io also receives the fixed About you choices if you shared them successfully. Neither service receives words typed under **Something else**.

The checkbox controls the email, not the fixed About you answers. Ordinary usage events do not carry the address. If you leave the address blank or sharing is off, NotBot does not send it.

Submitting the form sends no email immediately. Updates require a later email confirmation flow before they are sent. If submission fails partway through, your address may already be in PostHog or Customer.io; you can retry or request deletion. After updates begin, the unsubscribe link in each email stops future emails; it does not unlink your address from usage data. To unlink your address or request deletion of stored answers and contact data, write to privacy@notbot.local. Turning off **Share usage data** stops new analytics and profile updates, but a submission already in flight may still finish. It does not delete data already in PostHog or Customer.io. This page is the NotBot privacy policy.

## What memory learns from

Memory notes come only from your own messages, your answers in setup's About you step, and the notes you add. NotBot never learns them from its replies, websites, or app data. When you connect Gmail, NotBot also reads your recent sent email to learn your writing style, without facts or names. See [Memory](/use/memory/).

The personal ideas on **Scheduled** read the same messages, at most once a day, only while **Save memories from chats** is on and only after new messages. They are saved as up to three short ideas, never as memory notes. Turning off **Save memories from chats** hides them, and **Remove all data** deletes them. See [Ideas from your messages](/use/schedules/#ideas-from-your-messages).

## Delete your data

- **A memory:** open **Settings → Memory**, select the note, and choose **Forget**. You can also ask NotBot to forget something.
- **A Vault item:** open it in **Vault** and delete it.
- **A website sign-in:** NotBot's browser stays signed in to websites you sign in to. Ask NotBot to sign out of the website. **Remove all data** clears every sign-in.
- **An app:** disconnect it in **Apps**.
- **Everything in the desktop app:** select **Remove all data** in **Settings → Privacy & data**. NotBot deletes your profile (including your **Analytics ID**), its private computer, and unsent drafts, then opens setup again. The app stays installed, and no server data is deleted. If you also want notbot to delete your usage data or conversation traces, copy your **Analytics ID** first.
- **A source install or server:** stop it, then remove its data folder and Docker volumes. See [Server operations](/deploy/server-operations/).

Uninstalling the desktop app keeps its data. A connected service may still list NotBot until you remove it there. To remove notbot's connection service records, write to privacy@notbot.local.

:::caution
You can't clear only your chat history yet. **Remove all data** deletes it along with everything else.
:::

## Where this is enforced

[`src/server/traces.ts`](https://github.com/notbot-io/notbot/blob/main/src/server/traces.ts) and [`src/server/personal-data.ts`](https://github.com/notbot-io/notbot/blob/main/src/server/personal-data.ts) (traces) · [`src/server/analytics.ts`](https://github.com/notbot-io/notbot/blob/main/src/server/analytics.ts) (usage data) · [`src/server/memory-learning.ts`](https://github.com/notbot-io/notbot/blob/main/src/server/memory-learning.ts) (memory) · [`src/server/feedback-redaction.ts`](https://github.com/notbot-io/notbot/blob/main/src/server/feedback-redaction.ts) (feedback reports)

## Related resources

- [Trust and Vault](/trust/)
- [Conversation traces](/trust/conversation-traces/)
- [Security review guide](/trust/security-review/)
- [Security model and limits](/trust/security-model/)
- [License](https://github.com/notbot-io/notbot/blob/main/LICENSE)

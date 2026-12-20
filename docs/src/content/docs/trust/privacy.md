---
title: Your data and privacy
description: What leaves the machine that runs Mute, what stays, and how to delete it.
sidebar:
  order: 11
---

Mute keeps your data on the computer or server that runs it. This page shows what can leave that machine, which parts of it are off by default, and how to delete what is stored.

## At a glance

- **Nothing leaves the machine unless someone configures a service that receives it.** A source install or a server with an unconfigured `.env` has no analytics provider, no trace service, no feedback address and no updates endpoint. In that state Mute sends your work only to the model connection you set up and to the apps and websites you ask it to use.
- **Usage sharing is off by default.** It turns on only when the deployment sets `NOD_ANALYTICS_ENABLED=true` and a provider is configured. Whoever runs that deployment chooses the provider and where its data goes, and is responsible for it.
- **Conversation traces are off by default.** When they are on, they go to the trace service that deployment configured. With none configured, nothing is sent.
- **This repository collects no email address.** The onboarding step that asks for one works only when the deployment sets `NOD_ONBOARDING_EMAIL_URL`, and it is not set in `.env.example`. The consent text describes what such a deployment does with the address.
- **Connected services receive what you ask Mute to do.** Your model services receive the conversation and what Mute reads for your work. App calls pass through the connection service the deployment configures. The [trust check](/trust/approvals/) controls each app action.
- **Saved passwords and cards are in Vault.** They are encrypted on the machine that runs Mute. See [how Vault stores secrets](/trust/vault/#how-vault-stores-secrets).

## What leaves the machine

| Receiver                            | What it receives                                                                                                                                                                                                                                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your model services                 | Your conversation, what Mute reads for you, including app windows it reads with [computer use](/connect/computer-use/), and screenshots. To write and check a confirmation question, the action Mute proposes, its arguments and target details, and your recent messages for their language. |
| Decision services, if you add them  | Each action Mute checks, with your messages and rules                                                                                                                                                                                                                                     |
| The apps you connect                | The actions Mute runs in them                                                                                                                                                                                                                                                             |
| The connection service, if set      | Your app connections and the actions Mute sends                                                                                                                                                                                                                                           |
| Telegram and WhatsApp               | The messages in those chats                                                                                                                                                                                                                                                               |
| Websites                            | What Mute browses, fills in, or submits, and the icons of your apps and logins                                                                                                                                                                                                            |
| Search provider                     | Built-in web searches, when a provider is configured                                                                                                                                                                                                                                      |
| Google Flights                      | Flight searches: airports, dates, traveller counts, cabin, stop limit, currency and language, sent from your network without a Google account                                                                                                                                              |
| Your voice service                  | [Voice messages](/use/channels/#files-and-voice-messages) you send, and the text of voice replies                                                                                                                                                                                          |
| Analytics provider, when configured | Screens and features used, kinds of tasks, timings, costs, failures, device and browser details, pseudonymous IDs, and your onboarding and survey answers. Never your messages, Mute's replies, or what Mute read                                                                          |
| Trace service, when configured      | The conversation, after Mute masks the personal details it recognizes on your machine                                                                                                                                                                                                     |
| Feedback address, when configured   | The bug report you review and send, with known secrets and recognized personal details masked                                                                                                                                                                                             |

Model keys Mute saves are encrypted at rest. Keys you set in a shell or `.env` file use that configuration's storage protections. Mute does not add model keys to prompts, its workspace or its browser.

### What an operator decides

A deployment that turns on analytics, traces or feedback chooses the service behind each switch, its region and its retention. This repository does not run any of them, so it holds no data you send to them and cannot delete it for you. Ask whoever runs your deployment.

The code accepts an analytics provider that implements person properties; PostHog is one it supports. Mute writes the onboarding answers you shared as fixed properties there, and nothing typed under **Something else**.

## Where your data lives

|                 | Desktop app                                                                                                                                                                                                                                                          | Source install                     | Self-hosted server                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------- |
| Runs on         | A private virtual machine on your computer                                                                                                                                                                                                                           | Docker containers on your computer | Your server                        |
| Data folder     | Mac: `~/Library/Application Support/nod/` and `~/.nod-desktop/`. Windows: `%APPDATA%\nod\` and the `nod-` WSL distribution. Linux Flatpak: `~/.var/app/io.mute.mute/config/nod/` and `~/.nod-desktop/` | `.local/` and Docker volumes       | Docker volumes and its `.env` file |
| Who can read it | You                                                                                                                                                                                                                                                                  | You                                | Anyone who administers the server  |

Those folder names still carry the upstream `nod` name. See [deferred work](https://github.com/Ansygroup/mute/blob/main/DEFERRED-WORK.md) for the rename.

For what Mute stores and for how long, see the [Security review guide](/trust/security-review/#what-mute-stores).

## Built-in web search and retention

Built-in web search runs in the Mute server, outside the workspace. The search provider receives the query and search options, and fetching a result page contacts that website. Without a configured provider, built-in search is unavailable.

Search data can be kept in several places:

| Place                        | What can be kept                                                                        | Retention                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Your Mute runtime            | Search queries and results in saved session transcripts and turn logs                   | No automatic expiry. See [local storage](/trust/security-review/#what-mute-stores).      |
| Local page cache             | Fetched page content                                                                    | One-hour cache validity. Cleanup runs when the extension uses the cache.                 |
| Usage analytics, when on     | Tool names, timings and bounded technical values                                        | Query text and results stay out.                                                         |
| Conversation traces, when on | Queries and results included in model requests and replies, after best-effort redaction | The configured trace service sets the retention.                                         |
| Search provider and websites | Queries, search options, requests and returned content                                  | Their own terms apply.                                                                   |

Mute does not promise a storage period or region for a search provider. Check the account's current agreement and settings.

## Feedback

A report sent with **Report bug** goes to the recipient the dialog names. There is no built-in recipient: **Report bug** is off until the deployment sets `NOD_FEEDBACK_URL`. It includes a diagnostic report unless you untick it, and it can include recent messages and tool results with known secrets and recognized personal details masked. Select **Review** to check it before you send.

Your Mute runtime redacts the report before it goes to that recipient. Redaction can miss personal details, so review the report before you send it.

See [Report contents and limits](/deploy/troubleshooting/#report-contents-and-limits).

## Email updates

This repository collects no email address. The onboarding step that asks for one appears only when the deployment sets `NOD_ONBOARDING_EMAIL_URL` and configures an analytics provider; neither is set in `.env.example`. Its consent text then reads: "I agree that my email is sent to the analytics service and updates endpoint this deployment is configured with, so its operator can email me updates." A deployment that turns this on must write its own consent text, name its own service, and handle deletion requests itself.

## What memory learns from

Memory notes come only from your own messages, your answers in setup's About you step, and the notes you add. Mute never learns them from its replies, websites, or app data. When you connect Gmail, Mute also reads your recent sent email to learn your writing style, without facts or names. See [Memory](/use/memory/).

The personal ideas on **Scheduled** read the same messages, at most once a day, only while **Save new notes** is on and only after new messages. They are saved as up to three short ideas, never as memory notes. Turning off **Save new notes** hides them, and **Remove all data** deletes them. See [Ideas from your messages](/use/schedules/#ideas-from-your-messages).

## Delete your data

- **A memory:** open **Settings → Memory**, select the note, and choose **Forget**. You can also ask Mute to forget something.
- **A Vault item:** open it in **Vault** and delete it.
- **A website sign-in:** Mute's browser stays signed in to websites you sign in to. Ask Mute to sign out of the website. **Remove all data** clears every sign-in.
- **An app:** disconnect it in **Apps**.
- **Everything in the desktop app:** select **Remove all data** in **Settings → Privacy & data**. Mute deletes your profile, its private computer, and unsent drafts, then opens setup again. The app stays installed, and no server data is deleted.
- **A source install or server:** stop it, then remove its data folder and Docker volumes. See [Server operations](/deploy/server-operations/).

Uninstalling the desktop app keeps its data. A connected service may still list Mute until you remove it there.

:::caution
You can't clear only your chat history yet. **Remove all data** deletes it along with everything else.
:::

## Where this is enforced

[`src/server/traces.ts`](https://github.com/Ansygroup/mute/blob/main/src/server/traces.ts) and [`src/server/personal-data.ts`](https://github.com/Ansygroup/mute/blob/main/src/server/personal-data.ts) (traces) · [`src/server/analytics.ts`](https://github.com/Ansygroup/mute/blob/main/src/server/analytics.ts) (usage data) · [`src/server/composition.ts`](https://github.com/Ansygroup/mute/blob/main/src/server/composition.ts) (which services a deployment wires) · [`src/shared/onboarding.ts`](https://github.com/Ansygroup/mute/blob/main/src/shared/onboarding.ts) (consent text and links) · [`src/server/feedback-redaction.ts`](https://github.com/Ansygroup/mute/blob/main/src/server/feedback-redaction.ts) (feedback reports)

## Related resources

- [Trust and Vault](/trust/)
- [Conversation traces](/trust/conversation-traces/)
- [Security review guide](/trust/security-review/)
- [Security model and limits](/trust/security-model/)

# Architecture

What Mute is, and what happens to one message. This page is the one to read before opening any
code. It is a summary of `docs/code-map.md`, which is the evidence: every claim here is cited to a
file and a line there, and where the two disagree the map wins and this page is what gets fixed.

Mute is a personal agent that runs on your own machine. It works through a real browser and a
workspace of its own, takes a task in plain language, and asks for approval before it sends, books,
buys or changes anything on your behalf. It is a fork of [Nod](https://github.com/doorlessai/nod)
and it is a research preview.

## One turn, end to end

1. **The message arrives.** `POST /api/messages` (`src/server/app.ts:965`) validates the body and
   hands it to `submitUserMessage` (`src/server/thread.ts:1052`), which stores the owner's message
   and puts a turn on the queue with `enqueueTurn` (`src/server/thread.ts:885`). The queue is
   pg-boss's `thread-drain` (`src/server/thread.ts:123`, created at `:1711`). A scheduled wake
   enters the same queue by calling `enqueueTurn` directly (`src/server/schedules.ts:411`), so there
   is one turn path and not a second one for background work.
2. **A worker claims it.** `drainThread` (`src/server/thread.ts:2302`) claims turns for one thread
   at a time with `claimTurns` (`:2155`) and runs `executeTurn` (`:2562`). Initiative work has its
   own queue and cannot be claimed by this lane (`:2117-2129`).
3. **The turn is billed before it runs.** `executeTurn` resolves the model route, then calls
   `runTurn` as wired in `src/server/composition.ts:2827`, and that call is wrapped in the ledger:
   `ledger.withTurn(...)`, with `spendingLimit` and `checkIn` handed to the runtime. The ledger is
   `createLedger` (`src/server/ledger.ts:310`): it writes one `model_usage` row per model request,
   and refuses with `spendingLimitReached` (`:37`) when the month's cap is spent. The cap comes from
   `limitsInput` (`:68`) and is enforced at `:575`. Inside the turn the runtime also tracks the
   turn's own spend (`src/runtime/index.ts:528-548`) so a check-in budget can stop it mid-turn.
4. **The prompt is assembled.** `systemPrompt` (`src/runtime/prompt.ts:31`) plus the memory blocks
   (`src/runtime/prompt.ts:66-134`). A linked page and an attached document are read before the
   request is built (`src/runtime/page-text.ts`, `src/runtime/document-text.ts`), because a
   tool-less turn could not fetch them itself.
5. **The model is called.** `createAgentRuntime(...).runTurn` (`src/runtime/index.ts:478`) runs the
   turn; the provider is the Pi runtime (`src/providers/pi/models.ts`). A keyless turn does not call
   the provider directly: it calls this server's own gateway, `/v1/free-tier`
   (`src/server/models.ts:342-347`), which owns the provider chain, the fit check, the keyed retry
   and the training-policy gate. The request body is finalized in exactly one place,
   `finalProviderBody` (`src/shared/provider-request.ts:39`).
6. **Tools run inside the turn.** Every call goes through `runTool`
   (`src/runtime/index.ts:1705`, `:1948`) and every call passes the autonomy gate `decideToolCall`
   (`src/shared/autonomy.ts:122`) before it executes. The registry is `toolDefinitions`
   (`src/runtime/tools.ts:527`, built with `defineTool` at `:182`).
7. **The reply is written and streamed.** The answer streams to the browser over server-sent events
   at `GET /api/events` (`src/server/app.ts:1070`) and is persisted as the assistant message
   (`src/server/thread.ts:1520`). That row is the bubble.

```mermaid
sequenceDiagram
  participant U as Owner (web or channel)
  participant A as app.ts (HTTP)
  participant T as thread.ts (queue + turn)
  participant L as ledger.ts (budget)
  participant R as runtime/index.ts (turn)
  participant P as prompt.ts + provider
  participant G as free-tier gateway (keyless only)
  U->>A: POST /api/messages
  A->>T: submitUserMessage then enqueueTurn (thread-drain)
  T->>T: drainThread, claimTurns, executeTurn
  T->>L: withTurn (monthly cap, checkIn)
  L-->>T: allowed, or spendingLimitReached
  T->>R: runTurn(context)
  R->>P: systemPrompt + memory + page/document text
  P->>G: POST /v1/free-tier (keyless)
  G->>P: provider answer, or a refusal with its reason
  R->>R: tool call, decideToolCall, then runTool
  R-->>T: reply text, usage, status
  T->>T: INSERT messages (role='assistant')
  T-->>U: SSE /api/events
```

## Processes, daemons and isolation

- **One server process.** `src/server/index.ts` boots a Fastify app (`src/server/app.ts`) with
  Postgres behind it, and pg-boss queues for turns (`thread-drain`, `initiative-drain`).
- **Desktop is a shell around that server.** Electron's main process (`desktop/main/main.mjs`) forks
  the engine as a utility process (`:3263`), the engine serves on `http://127.0.0.1:<port>`
  (`:3204`), and the window loads that origin. The window is a renderer, not a second brain.
- **The workspace is a container.** `containerWorkspace` (`src/providers/docker/adapters.ts:76`)
  runs one shared container by default (`WORKSPACE_CONTAINER` overrides the name) with a workspace
  root under `<dataRoot>/workspaces`. Per-task containers exist as a plan built in
  `src/shared/container-per-task.ts` (name, labels, mounts, limits) and wired by
  `taskContainerAdapters` (`src/providers/docker/adapters.ts:32`).
- **The browser is a daemon.** `src/providers/agent-browser/index.ts` starts a browser daemon per
  scope and speaks to it over its CLI; a cold daemon is retried three times before it is called
  unresponsive (`:889-900`).
- **The desktop hand is a child process.** DeskDive over MCP stdio, one child per call, behind
  `MUTE_DESKTOP_HAND` (`src/runtime/desktop-tools.ts`). The Windows hand (`windows-client/`) speaks
  the same protocol and implements the transport only.

## Credentials

Secrets live in the vault, not in prompts and not in the conversation. Values are sealed with
AES-256-GCM and bound to their entry through additional authenticated data
(`src/server/vault-crypto.ts:3`), the key comes from a key store (`checkedKeyStore`,
`src/server/vault.ts:240`), and access is decided per origin and per app grant
(`src/server/vault-access.ts`, `src/server/vault-app-grants.ts`). A fill is an action the runtime
takes, not text the model ever sees.

## The provider chain

A keyed turn calls the provider the owner selected (`src/server/models.ts` holds the connections).
A keyless turn calls `/v1/free-tier` on this server, and the chain behind it is
`src/server/free-tier/providers.ts` (which providers, in what order), `router.ts` (which one answers
now, and why one was skipped: cooldowns per failure kind, including `request-shape` for a 400 that
is our own request), and `gateway.ts` (the request, the retry, the usage record). Both roads share
one body finalizer (`src/shared/provider-request.ts:39`), which is why a rule like "never send an
empty tool list" lives there and not at a call site.

## Where do I change X

| Change                                     | Where                                                                                                                                                                                                                |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a tool                                 | Define it in `src/runtime/tools.ts` (`defineTool` `:182`, registry `:527`), then classify it in `src/shared/autonomy.ts`: an unclassified tool is closed, and `tests/autonomy.test.ts` fails until it is classified. |
| Add or change a model provider             | `src/server/models.ts` for the connection the owner selects, `src/providers/pi/models.ts` for the runtime that calls it. For the keyless road, `src/server/free-tier/providers.ts`.                                  |
| Change the system prompt or the greeting   | `src/runtime/prompt.ts:31` (`systemPrompt`). The lite variant a free-tier attempt answers under is chosen by `usesLitePrompt` in `src/providers/pi/index.ts`.                                                        |
| Change the budget cap                      | `src/server/ledger.ts`: `limitsInput` (`:68`) for the shape, `:575` for the monthly refusal. The per-turn guard is `src/runtime/index.ts:528`.                                                                       |
| Add or change a screen                     | `src/web/pages/` for the component, `src/web/app.tsx` for the route, `src/web/lib/navigation.ts` for the sidebar. Read §34 of the code map first: the one-surface rule turns destinations into cards, not routes.    |
| Change free-tier routing or cooldowns      | `src/server/free-tier/router.ts` (failure kinds and their windows), `providers.ts` (the chain's order).                                                                                                              |
| Change what the agent remembers or recalls | `src/providers/pi/memory-curator.ts` for what is kept, `src/runtime/prompt.ts:66-134` for what is put in a request and how much of it.                                                                               |
| Change what needs approval                 | `src/shared/autonomy.ts` (the three classes and `decideToolCall`), then `src/server/approvals.ts` for the card, the grant and the spend.                                                                             |
| Change schedules, wakes or background work | `src/server/schedules.ts` (`createSchedules`), and `src/server/initiative-sweep.ts` for the work nobody asked for.                                                                                                   |
| Add a database table                       | The module that owns the table: every table is created with `CREATE TABLE IF NOT EXISTS` in the file that uses it. There is no migration directory, so a schema change is a code change in that module.              |

## What this page does not cover

Capabilities (PDF, Word, audio, video, images), the desktop build, onboarding, billing and the
release path are in `docs/code-map.md`, one section each. If you need to know why a line is the way
it is, the map records the measurement that decided it, with its date.

# Code map

Where each subsystem lives, what it does, how it is wired, and what it stores.

**New here? Read `ARCHITECTURE.md` first** (2026-12-19): one page, one message end to end, the processes, the credential store, the provider chain, and a table of where to change the ten common things. It cites this file for every claim; where the two disagree, this file wins and ARCHITECTURE.md is what gets fixed. **Then `docs/code-map-index.md`.** It is the entry point, one row per file (110 rows as of 2026-12-21; this line said 47 for three passes after the index had grown, which is the stale line this pass found), each naming the question that file answers and the section here that cites it. This file stays the evidence; the index is the way in. If a row and this file disagree, this file wins and the index is the thing to fix.

- Anchor: `main` at `805ad58c` (2026-12-21, 15:52). The first version was written at `af4ef33`; the passes since folded in 95 commits to `728f9baff`, 111 to `5957fdd22`, 167 to `762f60b43`, 101 to `73f810a46`, 21 the same day to `db4f82e8a`, 59 to `12687cb89`, 2 to `cde8e5085`, 9 to `7e3eef448`, 30 to `fa8c25afd`, 9 to `f0f9732db`, 22 to `132d47b58`, 30 to `4d73c542d`, 20 to `1a1d19655`, 11 to `531bafb9`, 89 more to `09eb2440`, 20 more to `9e7fe290`, 13 more to `2776492a`, 59 more to `eb68ea97`, 14 more to `05d1c96c`, 32 more to `5eb35cef`, 12 more to `f2725f51`, and one merge (#1040) to this anchor. Line numbers are from the anchor and drift with edits; paths are the stable part.
- Every claim below was read from the source in this repository at that commit. Nothing here comes from another document or from memory.
- Legend: **verified** = read in the code named. **unverified** = not confirmed by reading; treat as a lead, not a fact.
- A file that moves, or a subsystem that appears or is removed, changes this map in the same change.
- §16 records what each subsystem weighs and §17 records how other projects solve the same problems. §18 answers which named products Mute already matches. §15 lists what is decided but not done, and what this pass could not verify.

Layout: `src/server` (product policy, HTTP, state), `src/runtime` (prompt, tool registry, turn execution), `src/ports` (capability interfaces), `src/providers` (vendor and container adapters), `src/apps` (per-app connectors), `src/web` (React UI), `src/shared` (types and rules used on both sides), `desktop` (Electron shell), `docs` (this site).

---

## 1. Boot and composition

**What it does.** Starts one Fastify process, initialises the database, builds every adapter, wires services, then serves the API and the web build.

**Files**

- `bin/mute.mjs` — the `bin` entry from `package.json`.
- `scripts/start.mjs` — `pnpm dev` / `pnpm start`: prepares the local Postgres and environment, then runs the server.
- `src/server/index.ts` — process entry. `createDefaultAdapters(process.env, computer)` then `createApplication(...)`; Vite middleware in dev, `@fastify/static` plus SPA fallback in production; SIGINT/SIGTERM shutdown closes the app and the pool; desktop handshake over `parentPort` (`nod-starting`, `nod-runtime`, `mute-ready`).
- `src/server/config.ts` — env contract: `MUTE_DATA_ROOT` (default `.local`), `DATABASE_URL`, `MUTE_WEB_ROOT` (default `dist/web`), `MUTE_DESKTOP`, `MUTE_DESKTOP_OWNER_ID`, `MUTE_DESKTOP_AUTH_TOKEN`, `MUTE_ENVIRONMENT`; owner id is `local-development` unless desktop.
- `src/server/env.ts` — the one place a process applies the environment namespace: `dotenv`, then `applyEnvNamespace(process.env)`, so a deprecated `NOD_*` name is announced once before any setting is read.
- `src/shared/env-namespace.mjs` — `MUTE_*` and `NOD_*` as two names for one setting: each is published under the other, the supported name wins when both are set, and an old name warns once, naming both.
- `src/server/composition.ts` — 3654 lines. `createDefaultAdapters` (380) picks every provider; `createApplication` (831) builds services and routes. AGENTS.md makes this the only place that selects providers.
- `src/server/db.ts` — pool, `initializeDatabase()` (threads, turns, messages, artifacts, approvals, preferences, permission rules, card offers and interactions, tool usage, turn events, feedback drafts, model call traces).
- `src/server/locks.ts` — `nod_locks` table and helpers.
- `src/server/transaction.ts` — `transaction`, `afterCommit`, `afterRollback`.
- `src/server/failure-log.ts` — failure logging used everywhere.
- `src/server/doctor.ts` — `pnpm doctor` self-check.

**Wiring order inside `createApplication`** (verified): `initializeDatabase()` 950, lanes `createLanes` 1008, runtime `createAgentRuntime` 1063, memory `createMemoryService` 1139, `createProcedureCurator` 1235, tasks `createTasks` 1342, vault `createVault` 1689, proactivity `createProactivity` 2289, `createVaultAccess` 2340, thread consumers `startThreadWorkers` 2408.

**Stores.** `nod_locks`, `private_objects` (see §5), plus the tables owned by each module in §14.

**Gaps.** `createApplication` is 3654 lines and holds ordering knowledge nothing tests directly. Every name above is read under both its `MUTE_*` and its `NOD_*` name; the deployment layer still interpolates the old names, which is the `DEFERRED-WORK.md` item.

---

## 2. HTTP API

**What it does.** One Fastify 5 app under `/api`, owner-scoped, with an access key for local use.

**Files**

- `src/server/app.ts` — `createApp` (304). Core routes: `/api/health`, `/api/desktop/status`, `/api/configuration`, `/api/state` (UI bootstrap), `/api/messages` (plus `/search`, `/around/:id`, `/:id/reaction`), `/api/conversation/reset`, `/api/conversation/restart-context`, `/api/interactions/:id/select`, `/api/thread/stop`, `/api/events` (SSE), `/api/uploads`, `/api/uploads/renew`, `/api/artifacts/:id`, `/api/artifacts/:id/metadata`, `/api/browser`, `/api/browser/screen`, `/api/browser-handoff` (plus `/stream`, `/frame-ack`, `/done`, `/save-login`, `/navigate`).
- `src/server/access.ts` — `registerLocalAccess` (32): owner key, the `/#access=` bootstrap, `/api/access`, and the exempt paths (webhooks, OAuth callbacks).
- `src/server/network.ts`, `src/shared/loopback.ts` — host, port and origin resolution, loopback rules.

**Route pattern.** Bigger modules build a service that returns `registerRoutes(app)`: `vault.ts:1149`, `schedules.ts:1410`, and the same shape in `ledger.ts`, `tasks.ts`, `models.ts`, `personal.ts`, `channels.ts`, `integrations.ts`, `discovered-connections.ts`, `computer-use.ts`, `live-transcription.ts`, `speech-settings.ts`, `account.ts`, `browser-neko.ts`, `browser-live.ts`, `feedback.ts`, `free-tier/gateway.ts`, `local-files.ts`, `onboarding-*.ts`, `payments.ts`, `permission-rules.ts`, `proactivity.ts`, `receptionist-demo.ts`, `schedule-ideas.ts`, `turn-traces.ts`, `triage.ts`, `activity-log.ts`, `audio-messages.ts`, `link-previews.ts`, `phone-offer.ts`, `privacy.ts`, `weather.ts`. Smaller modules export `registerX(app)`: `registerLocalAccess`, `registerPrivacyNotice`, `registerLinkOpened`, `registerWeather`, `registerBrowserLive`, `registerBrowserNeko`, `registerWorkAdmission`, `registerSpeechSettings`, `registerAudioMessages`, `registerAnalyticsRoutes`, `registerFreeTierGateway`, `registerPermissionRuleRoutes`, `registerReceptionistDemo`, `registerLiveTranscription`.

**Route families** (163 distinct `/api` paths, found by search on 2026-12-10). Chat side: the core list above. Then, by owning module: `models.ts` → `/api/models*`; `ledger.ts` → `/api/trust`, `/api/trust/entries*`, `/api/trust/limit`, `/api/usage/work`; `permission-rules.ts` → `/api/rules*`; `vault.ts` → `/api/vault*`; `vault-access.ts` → `/api/vault/activity`; `schedules.ts` → `/api/schedules*`, `/api/schedule-runs`; `schedule-ideas.ts` → `/api/schedules/ideas`; `tasks.ts` → `/api/tasks*`; `proactivity.ts` → `/api/prepared/:id`; `personal.ts` → `/api/memory*` (notes, export, import, archive, skills); `channels.ts` → `/api/channels`, `/api/webhooks/:provider`; `channel-settings.ts` → `/api/channel-settings*`; `integrations.ts` and `discovered-connections.ts` → `/api/apps*`; `computer-use.ts` → `/api/computer-use*`; `local-files.ts` → `/api/local-files/keep-out`; `speech-settings.ts` → `/api/speech*`; `live-transcription.ts` → `/api/transcription/*`; `onboarding-profile.ts` and `onboarding-suggestions.ts` → `/api/onboarding/*`; `account.ts` → `/api/account*`, `/api/session`; `feedback.ts` → `/api/feedback*`; `turn-traces.ts` → `/api/traces`, `/api/turns/:id/trace`; `free-tier/gateway.ts` → `/api/free-tier/status`; `payments.ts` → `/api/payment-requests/*`; `activity-log.ts` → `/api/trust/export`; `audio-messages.ts` → `POST /api/messages/audio`; `browser-neko.ts` → `/api/browser/neko*`; `browser-live.ts` → `/api/browser/live`; `phone-offer.ts` → `/api/phone-offer`; `triage.ts` → `/api/preferences`; `link-previews.ts` → `/api/link-preview/opened`; `weather.ts`, `privacy.ts`, `receptionist-demo.ts` own the rest. `work-admission.ts` registers no route: it adds an `onRequest` hook that refuses every request with 503 while the runtime prepares an update, and exempts `/api/events`.

**Gaps.** No generated route index and no test that asserts the route list, so a route can appear without any inventory noticing. `app.ts` mixes the chat API with browser handoff in 1248 lines.

---

## 3. Runtime turn loop

**What it does.** Serialises work per thread: a turn is queued, claimed under a lease with a monotonic fence, executed by the agent runtime, and every write is fenced so a Stop or an expired lease refuses it.

**Files**

- `src/server/thread.ts` — 3642 lines, the loop. `boss` (179, `PgBoss`), queue name `thread-drain` (111), `enqueueTurn` (792), `startThreadWorkers` (1984), `drainThread` (2148), plus `withTurnLock`, `submitUserMessage`, `cancelTurns`, `stopThread`, `resetThread`, `restartChatContext`, `clearChatContext`, `resumeTurn`, `finishTurn`, `failTurn`, `failAtLimit`, `claimTurns`, `sweepExpiredTurns`, `reconcileQueuedTurns` and `executeTurn`.
- `src/runtime/index.ts` — 2179 lines. `createAgentRuntime` (331) and `runTurn` (405): builds the `ExecutionScope`, prepares memory, runs the agent, turns tool calls into results, enforces the reply gate and evidence rules.
- `src/runtime/turn.ts` — the `Turn` contract the tools see: `reply`, `pause`, `evidence`, `checkReply`, `claims`, `visited`, `delegate`.
- `src/server/turn-chain.ts` — SQL fragments for superseding turns, withdrawn turns, work kind and origin.
- `src/server/turn-cancellation.ts`, `src/server/pending-calls.ts`, `src/server/restart-resume.ts` — stop propagation, `pending_tool_calls` for uncertain calls, resume after restart.
- `src/server/loop-guard.ts` — `loop_events`; repeated-call and repetition guards.
- `src/server/reply-gate.ts`, `src/server/verify-reply.ts`, `src/server/echo-check.ts` — reply shape gate, claim verification, echo check.
- `src/server/ledger.ts` — `model_usage` cost ledger, `app_actions`, `spending_limits`, `preparation_reservations`.
- `src/server/turn-traces.ts`, `src/server/traces.ts` — `model_call_traces`, `/api/traces`.
- `src/server/turn-meter.ts` — `createTurnMeter(pool, ownerId)` returns `(turnId, sessionId, timeZone)` and reads one row: the provider's own `prompt_tokens` and `completion_tokens` for the last recorded request in that session, the wall seconds of that turn, and today's `tool_usage` call count and started-turn count in the owner's own day. The turn carries it as `context.meter`, `src/runtime/prompt.ts` puts it in the request, and the guide says to answer cost and usage questions from it and never to state what is left. There is no remaining figure anywhere in it: what is left of a provider's allowance is not something we can measure. One query, no model call, no provider round trip.

**Flow (verified).** `enqueueTurn` inserts a `turns` row (`status='queued'`, `session_id`, `source`, `channel`, optional `start_after`) and calls `boss.send('thread-drain')`. The worker (`localConcurrency: 1`, `batchSize: 20`) calls `drainThread`, which runs `taskChecks`, then `claimTurns`: it locks the thread row, takes queued turns in `created_at` order while skipping any session that already has a running turn, and sets `status='running'`, `fence_token=fence_token+1`, `lease_expires_at`. `executeTurn` resolves the model through `workModel`, builds analytics properties, then calls `runTurn`. `drainNext` re-sends the drain so the next turn starts. `sweepExpiredTurns` fails turns whose lease expired; `reconcileQueuedTurns` re-sends drains after a restart. Two newer pieces sit in that flow: `statedRetryHoldMs` (`src/shared/model-quota.ts`) holds a turn up to `maxStatedHoldMs` (90 s) when a provider states when its allowance frees, and `rejectedToolName` (`src/shared/tool-rejection.ts`) lets `runTurn` declare a tool the provider named in a rejection and ask once more instead of failing the turn. `judgeReply` (`src/shared/action-claims.ts:94`) marks a reply that claims finished work while no tool call succeeded: the turn records it in `turns.unverified_claim` and the reply is left as written, not edited. A turn now carries four timestamps on `turns` (`received_at`, `first_token_at`, `first_send_at`, `complete_at`), and `/api/timings` (`src/server/app.ts:424`) returns p50, p95 and max for each through `turnTimings` (`src/shared/timings.ts`). Two provider marks sit beside them, `provider_sent_at` and `provider_first_byte_at` (`src/server/turn-marks.ts`, written once per turn from the request log), so the wait before the first token is split into the time before the answer's request left, the provider's own queue and prefill; a keyless turn carries neither, because its provider call is made by this server's gateway in another request context and a mark there would time a localhost hop. An outgoing body is fitted to the provider's ceiling before it is sent (`fitRequest`, `src/server/request-log.ts:34`): a single message over half the budget is cut, then the oldest messages are dropped, the first and the newest are never touched, and every trim writes one line naming the host and the size before and after.

**A linked page is read before the request, on a tool-less turn.** `src/runtime/page-text.ts` (`urlsIn`,
`pageTexts`) takes up to two public links out of the owner's message (the same `previewableUrl` check the chat
previews with, so a private address, a sign-in page or a token-bearing URL is never fetched), reads each through
the `PageReader` port (`src/providers/public-web/page.ts`, over `publicUrl` and the preview transport: pinned
address, capped body, redirects followed only to another public address), and extracts the text with
`src/shared/html-text.ts` (parse5; `article`, then `main`, then `role=main`, then `body`; nav, footer, aside,
script and form dropped; 8,000 characters kept and the cut named). All the links of a turn share an
8,000 ms budget (`pageBudgetMs`), and a page that does not answer inside it is named unread rather than waited
for: the reading is time the owner waits for, before the one call the tier allows. The runtime attaches the result as
`context.pages` and `src/runtime/prompt.ts` names it. Verified by `tests/page-read-without-a-key.test.ts`, whose
fixture is a page with a known sentence, a nav and a footer.

**Tables.** `threads` (one active per owner, unique partial index), `turns` (fence token, lease, session, source, channel, background, proactive, withdrawn, start_after, `unverified_claim`), `messages`, `turn_events` (`summary` is the tool name on a `tool_start`, `outcome` is the short redacted result of the call on `tool_complete` and `tool_failed`), `card_offers`, `card_interactions`, `pending_tool_calls`, `loop_events`, `model_usage`, `model_call_traces`.

**Gaps.** `thread.ts` mixes queueing, message persistence, failure text, restart recovery and reactions in one file. Failure classification is spread across `transientProviderFailure`, `failureParts`/`failureText`, `hostFailure`, `errorType` and `failAtLimit` with no single table of outcomes. The one-bounded-retry rule lives only in `retriesTransientFailure` (148).

**Orchestrator: glue complete, isolation by deny list, still no caller (re-read 2026-12-14).** `wire.ts:41` (`runOrchestrated`) makes a worker a real turn: the caller supplies `enqueue` and `awaitTurn`, each worker gets the source id `orchestrator:<runId>:<taskId>:<attempt>`, and `limits.ts:11` caps a run at `maxParallelWorkers = 3` with `defaultTokenCeiling = 120_000` (`:22`, 60% of the 200k/day Groq allowance recorded at `src/server/free-tier/providers.ts:124-126`), overridable with `MUTE_ORCHESTRATOR_TOKENS`. **Isolation is a deny list now, not an allow list** (#750): `isolation.ts:37` (`workerDenied`) refuses by kind — money (`pay`, `checkout`, `purchase`, `billing`, `buy`, `order`), secrets (`vault`, `password`, `secret`, `api_key`, `credential`, `token`), permissions (`sign_in`, `login`, `account`, `permission`, `grant`, `access`) and speaking to someone outside (`send_email`, `send_message`, `post`, `publish`, `share`, `submit_form`) — and `:59` (`workerToolSurface(allTools)`) filters those out of the whole surface, so a tool added tomorrow reaches a worker without anyone editing this file. `slots.ts:20` (`laneSlots`) makes a worker's slot a lane lease rather than a private counter (#753), so the deployment's lane caps bound the run and a slot is released when the turn ends; `dispatch.ts` aborts the worker on timeout and stops an attempt before its retry (#751). **Still unreachable from a turn:** a whole-repo search this pass finds importers only in tests (`tests/orchestrator*.test.ts`); nothing in `src` imports `wire.ts`, `run.ts` or `slots.ts`, and `MUTE_ORCHESTRATOR` (`flag.ts:5`) is still the switch.

**What a dispatch cost (new this pass, #708).** `src/server/dispatch-cost.ts:42` (`createDispatchCost`) reads what each worker of a dispatch spent rather than tracking it again: turns run, wall time and the cost already recorded on its model calls, returned as `workers` plus a `total` with a `running` flag so a total is not read as final while a worker is still going. Wired at `src/server/tasks.ts:33`; `#712` fixed the report ordering to sort on a tie that exists.

**A stopped turn is recorded by the cause the runtime names (#808, and the follow-up that removed the phrase match).** The runtime already knows why a turn stopped early: the session ceiling sets `ceilingStopped` (`src/runtime/index.ts`, checked before every tool call) and a provider stopped at its model-call cap knows it stopped itself, so both report the cause on the result (`RuntimeResult.incomplete`, and the provider's `final` event). `src/server/thread.ts` records that cause as the failure before it reads the reply's words, so a turn the ceiling stopped cannot be counted as succeeded, and `src/shared/deferred-reply.ts` keeps only the promise phrases a reply can be recognised by. The phrase match it replaced existed because a capped reply says both "the request is not finished" and "I will carry on from here": measured 2026-12-15, five production turns were recorded as promises when every one of them had stopped at the cap.

---

## 4. Prompt assembly and its fixed parts

**What it does.** Builds the system prompt and the per-request body. The fixed text is a literal array in code, so it changes only by editing `prompt.ts`.

**Files**

- `src/shared/prompt-profile.ts` — two prompt profiles. The full prompt is 8,626 characters; `liteSystemPrompt()` is 1,175 and is used when a turn runs on a free-tier endpoint and the system prompt is the standard one (`src/providers/pi/index.ts:1351`). `isStandardSystemPrompt` recognises the standard prompt by its first line. The 8,626 figure predates `e43d44134` (#522), which drops 1,350 characters from the same prompt, so about 7,276 is the number to quote after that commit; `prompt-profile.ts` still carries the older one in its comment. `trimNotice(language, starved)` (`src/shared/trim-notice.ts`) is the one line the owner reads when a turn dropped older messages, in English and Arabic.
- `src/runtime/prompt.ts` — `systemPrompt(workspace, skills, task, background, compact)` (38); `requestMemoryBudget = 2500`; `prepareSentMemory` / `forgetSentMemory` (dedupe of memory already sent in the session); `compactMemory` (1024); `memoryForPrompt`.
- `src/runtime/skill-sections.ts` — skill list sections.
- `src/runtime/skills/VENDOR.json` — the vendored index: for each skill copied from another repository, its
  source URL, the upstream commit and a content hash over the skill folder. The hash is the published
  `skills-lock.json` version 2 recipe (`src/shared/skill-hash.ts`, vectors in `tests/skill-hash.test.ts`), not
  one of ours. `scripts/skill-catalog.ts --verify` recomputes every hash, compares the README's commit with the
  index's, and exits non-zero on drift; `pnpm lint` runs it, so a ported guide that drifts from its source fails
  CI. `--write` regenerates the index when a vendored skill is deliberately updated. 106 vendored skills at this
  anchor, 97 skills of our own with nothing to pin.
- `src/runtime/time-context.ts` — date and time formatting for the prompt.
- `src/shared/untrusted.ts`, `src/runtime/untrusted.ts` — untrusted-content wrapping.
- `src/shared/conversation-style.ts` — `conversationStyle`, `conversationLanguage`, `sourceWording`.
- `src/providers/pi/index.ts:1245` — appends `Tool guidelines:` (the deferred-tool line, codemode rules) to the system prompt.
- `src/providers/pi/compression.ts`, `src/shared/compaction-stages.ts` — context compaction stages and budgets.
- `src/shared/request-limits.ts`, `src/shared/history-cap.ts`, `src/shared/output-cap.ts` — size caps on the body, history and output.
- `docs/prompt-snapshot-2026-12-07.md` — a recorded snapshot of the prompt, for comparison.

**Fixed parts, in order** (read from the array). Identity and the authority rule; conversation style, language and source wording; the evidence rule (every number, quote, date or status carries its source, and unverified is labelled); the approval and spending rule (the server asks, so never pause for a manual go-ahead) with the line that an action is done only when a tool returned it; the browser guide (`browserGuide` or `compactBrowserGuide`); cadence (`conversationCadence` or `compactCadence`); the three-word report rule (done / not done / blocked) with card and delivery rules; the guides line listing `coreSkills` (`connected-apps`, `schedules-and-watches`, `artifacts`, `video-links`) plus the skills instructions; the memory rule (`memory_learn` is the only writer); workspace and browser separation with `share_file` delivery; the request-field rule (`notificationRule`, `quietHours`, `previousFailure`); then exactly one mode block — chat (delegate to `task start`), task (work only on the saved task, deliver once with `send_message {intent:"final"}`), or background — and, when the task has a tool limit, a final line naming the allowed tools plus `alwaysTaskTools`.

**Per-request additions.** Memory brief (cap 2500 characters, deduped against what the session already saw), recent conversation, workspace attachments, `notificationRule`, `quietHours`, `previousFailure`, task context.

**Gaps.** One function with a ternary per line; the `compact` variants duplicate whole paragraphs (`browserGuide` and `compactBrowserGuide`, cadence, skill guide), so a rule change has to be made twice. Nothing tests that a rule is present, and the snapshot in `docs/` is manual.

**Why these blocks repeat in the history (asked 2026-12-09; do not re-derive).** Two separate mechanisms, both deliberate.

- Owner context is a `custom` message, not a system message: `ownerContextCopies` in `src/providers/pi/index.ts:468-494` hooks the pi `context` event and appends one `{role:'custom', customType:'nod-owner-context', display:false}` only when `messages.some(isOwnerContext)` is false (`:471`); `prompt()` at `:1857-1863` compares the last copy's content with the current text and sends a new copy only when it differs. So it is added when it changes, never twice for the same text, and old copies stay in place on purpose so the cached prefix is not rewritten. The first line, "It replaces any earlier owner context in this conversation." (`src/runtime/prompt.ts:248`), is how the model is told to ignore the older copies.
- The time line repeats every turn: `instruct` at `src/runtime/index.ts:1678-1679` prefixes each turn prompt with `currentUserTime(...)`, and the same string is embedded in `observerInstruction` and `scheduledInstruction` at `:2040` and `:2050` and in the subagent prompt at `:1633`. Each turn is a new user message, so a second copy is a second turn, not a bug.
- The tests fix this behaviour: `tests/pi.test.ts:1686` asserts both the old and the new owner context are in one request, ordered old, new, then the new question (`:1772-1778`); `tests/pi.test.ts:1863` asserts resumed history is not replayed (`Older fixture context` appears exactly once, `:2010-2017`) and that newer history is not re-sent (`:2009`); `tests/pi.test.ts:6588` is the dedupe contract: unchanged text stays at one copy (`:6693-6695`), a change makes two (`:6697`) then three (`:6700`), compaction summaries carry none (`:6713`), the next turn carries one (`:6716`), and the earlier prefix is byte-identical (`prefixKept`, `:6685-6686`).
- Where the body is actually built, read from the packages themselves at 1.7.0 (`npm pack`, not `node_modules`). `@earendil-works/pi-coding-agent@1.7.0`: `buildSessionContext` at `dist/core/session-manager.js:285` (method `:1112`) assembles the transcript, and `convertToLlm` at `dist/core/messages.js:83` turns `custom` into `{role:'user', content:[{type:'text', text}]}`, so the owner-context copy reaches the provider as an ordinary user message. `@earendil-works/pi-ai@1.7.0`: per-provider `buildParams` builds the body — `dist/api/anthropic-messages.js:986`, where `transformMessages` (`dist/api/transform-messages.js:63`) and `convertMessages` (`:1142`) produce `params.messages` at `:1019`; OpenAI-compatible `dist/api/openai-completions.js:505` with `convertMessages` at `:807`; Responses `dist/api/openai-responses.js:243`; Google `dist/api/google-shared.js:188`. Mute's own code never builds the provider array; it only appends custom messages and wraps `streamSimple` (`src/providers/pi/index.ts:832-879`).

**The request ceiling now trims the history these blocks live in (new this pass, #592).** `src/shared/request-ceiling.ts:10` sets `REQUEST_HARD_LIMIT = 16_000` characters, `:19` `requestTargetShare = 0.92`, `:27` `summariseAtCharacters`; `src/server/request-log.ts:151` (`fitRequest`) fits a body to that ceiling and `:179` targets the share. `src/shared/request-budget.ts:170-192` drops history rows second, after the saved-memory block and before any tool, oldest first (`:211`), keeps the newest message and its instruction whole, and flags the case where the message alone is over the cap (`:206`) so the turn is refused rather than truncated. Consequence for the repeated blocks above: the older owner-context copies are history rows inside the request message, so a turn that hits the ceiling can drop them, and the trim is recorded rather than silent (`:193-206`). Sizes are measured before the call in `src/providers/pi/request-size.ts:12` (`requestCharacters`), `:23` (`historyCharacters`) and `:36` (`rememberRequestCharacters`).

**Reply review, difficulty and the request journal (new this pass).** Three things now sit between the model and the wire. `src/server/reply-review.ts:58` (`reviewReply`) and `:127` (`reviewAnswerBody`) check a draft before it is sent or relayed, and the free-tier gateway calls `reviewAnswerBody` (`src/server/free-tier/gateway.ts:23`). `src/shared/request-difficulty.ts:58` classifies a request `light` / `standard` / `hard` and the gateway and the provider list both read it (`gateway.ts:25`, `free-tier/providers.ts:1`). `src/server/request-journal.ts` writes a redacted record of each request (`recordRequest` `:130`, `redactSecrets` `:155`, `journalFile` `:77`), called from `gateway.ts:24` as `journalRequest` / `journalRouting`. Also new: `src/shared/deferred-reply.ts` (`deferredReply` `:25`, used by `src/server/thread.ts:98`) and `src/shared/final-drop.ts` (`logDroppedFinal`, used by `src/runtime/index.ts:75`).

**Reply timing and call placement (new this pass).** `src/shared/reply-timing.ts:16` (`replyTiming`) and `:25` (`anchorReply`) measure the wait between the first token and the first text, entered in `src/runtime/index.ts:9` and reported when the reply settles. `src/shared/turn-scope.ts` carries the turn id and the call index in `AsyncLocalStorage` (`enterTurn` `:10`, `nextCallIndex` `:15`, `currentTurnId`), entered at `src/runtime/index.ts:10` and read by `src/server/request-log.ts:28`, so one call line can be placed inside the turn that waited for it.

**Why a PDF and a Word file answered "this needs a provider key" (#811, 2026-12-16).** Extraction was local all along: `src/shared/pdf-text.ts` loads `pdfjs-dist/legacy/build/pdf.mjs` on demand (`:10`) and `src/shared/docx-text.ts` reads the package with `inflateRawSync` from `node:zlib` (`:1`, `:33`), both before the request is built (`src/runtime/document-text.ts`). Three things kept the text from arriving, and each is a separate fix:

- the reader asked the store for an image, so a PDF came back `unavailable`; the accepted media types now include `application/` (`src/runtime/index.ts`, the read path around `:1784`);
- the extracted text landed on `text` while the request builder reads `documentText` (`173f4d46`);
- `src/runtime/prompt.ts` told the model to answer "this needs a provider key in Settings" whenever it could not answer without a tool, so a missing key was blamed for a file that was never read. The rule is narrowed now: the key is named only when the failure is a key.
  After the three, the same two fixtures answer their own reference codes on the free tier. **Correction to §15:** that block said the PDF and the Word file are read "over `node:zlib`"; true for the Word file, wrong for the PDF, which goes through `pdfjs-dist`. Recorded here rather than edited silently there, because §15 is the block the dev lead wrote and corrected in #812.

---

## 5. Memory and the curator

**What it does.** Keeps one owner memory tree (facts and skills by area), learns only from owner messages, and selects the relevant part per request with a small model.

**Files**

- `src/server/memory.ts` — `createMemoryService` (85): `load` and `edit` with optimistic `expectedVersion`, `context()` for the prompt index, `watermark`; `importMemoryFile` (74).
- `src/server/memory-tree.ts` — tree schema, `maxBytes = 256 * 1024`, secret and card guards (`personalSecret`, `holdsCard`, `unsafe`), zod schemas for area, slug, path, fact and skill.
- `src/server/memory-ops.ts` — `applyOps`: applies curator operations with `invalid`, `source`, `quote`, `secret` and `full` rejections.
- `src/server/memory-learning.ts` — `createMemoryLearning` (94), `initializeMemoryLearning` (290): `memory_learn` reads the current owner message plus their last 10; sensitive topics gated.
- `src/server/memory-recall.ts` — `createMemoryRecall` (31): plan, then rank, then brief, using curator tasks `recall` and `aggregate` and search from `history.ts`.
- `src/server/procedure-curator.ts` — `createProcedureCurator` (25): pg-boss queue `procedure-curate`; inspects a completed task and proposes a reusable skill, optionally as `overlayFor` a built-in guide.
- `src/server/learned-skills.ts` — store, patch and restore learned skills; `/api/memory/skills*`.
- `src/server/project-memory.ts` — `createProjectMemory` (148), table `project_memory` (fact, decision, task, reflection, idea).
- `src/server/memory-lint.ts` — lint for stored notes.
- `src/ports/memory-curator.ts` — `MemoryCurator.curate({task, instructions, input, responseSchema, images})`; tasks: reflect, remember, recall, review, access, style, skill, plan, ideas, brief, vision, classify, activity, attention, check.
- `src/providers/pi/memory-curator.ts` — the curator on the pi model runtime, using `memoryModels` from `src/shared/model-defaults.ts`, with an instruction cache.
- `src/shared/memory.ts` — `memoryAreas = ['about','preferences','people','routines','lessons']`, `noteChars = 4000`, `skillChars = 6000`.
- `src/web/pages/memory.tsx`, `src/server/personal.ts` — memory UI and `/api/memory*`.

**Storage.** The whole tree is one JSON object in `private_objects` (Postgres object store, `src/server/object-storage.ts:14`), keyed in `memory.ts`, written with `expectedVersion` and retried twice on conflict. `project_memory` is a separate table. There is no per-note row.

**Project memory layers.** `createProjectMemory(pool, ownerId)` (`src/server/project-memory.ts`, 276 lines) keeps the `project_memory` table with five kinds (`fact`, `decision`, `task`, `reflection`, `idea`), five statuses (`open`, `in_progress`, `blocked`, `done`, `dropped`), four block reasons (`approval`, `money`, `secret`, `failed`, the first three owner-only) and a `wake_at`. Around it: `src/runtime/project-registry.ts` (a slug per URL and a Markdown index), `project-store.ts` (`<dataRoot>/projects/index.md` plus one file per project), `src/server/project-brief.ts` (a budgeted brief, `briefBudget` 2000, at most 12 open items, 8 decisions, 8 facts and 5 reflections; its own header records 890 characters against 4,809 for the same entries read in full), `project-extract.ts` (up to 20 paths and 3 decisions from a finished task, the file map merged rather than duplicated, every write checked against the trust gate first), and `project-review.ts` (§13).

**Gaps.** One object with a 256 KB ceiling, and only two retries on a conflicting write. Curator instruction text is long and inline in `memory-recall.ts` and `procedure-curator.ts`, and nothing pins it. `unverified`: how often the curator runs per turn and its cost ceiling.

**What memory costs on the request (new this pass).** `src/runtime/prompt.ts` caps the memory block it puts in a request: `memoryRequestBlockBudget = 1_500` characters, `memoryMaxItems = 8`, and `memoryItemTextCap = (budget - 87) / 8` (176 at the default), with `cappedMemoryItems` and `memoryBlockForRequest` building it; #743 raised the block from 500 characters and three items to these numbers. Recall no longer spends two model calls: `src/server/memory-recall.ts:98` states that recall answers from the notes and the record with no model call, and `:115` that the single ranking call happens only when nothing matched, never on an ordinary turn (`planDeadline`/`rankDeadline` are gone). Saving is gated in `src/shared/memory-save-gate.ts` (`memoryInstruction` `:7`, `askedToRemember` `:44`, `withoutSaveClaim` `:71`, called from `src/runtime/index.ts`), and message references are resolved in `src/server/memory-learning.ts:105` (`rememberRefs`) and `:112` (`resolveMessageRefs`).

---

## 6. Tool registry and tool search

**What it does.** Declares the agent's tools, exposes connected MCP tools as deferred namespaces, and keeps the declared set small by loading tools on demand.

**Files**

- `src/runtime/tools.ts` — 2374 lines. `toolDefinitions` (445): `flights`, `skills`, `send_message`, `read_source`, `proactive_issue`, `delegate`, `ask_user`, `react_to_message`, `browser`, `browser_run`, `sign_in`, `pay`, `apps`, `files`, `computer`, `manage_apps`, `memory`, `mute`, `task`, `share_file`, `create_audio`, plus `self_improve`, `project_memory`, `code_graph`, `delegate_code`, `delegate_land` and `unavailableFilesTool`. Also `connectedTools` (1378), which turns MCP server tools into deferred tools carrying a namespace and a guide; `muteTools` (1415), which builds the live tool objects; `mcpNamespaces` (1337), `mcpToolNames` (1363), `alwaysTaskTools = ['ask_user','send_message','share_file','task']` (1348), `taskToolAllowed` (1350), `memoryActions` (57), `muteActions` (68), `selfImproveActions` (1168), `normalizePresentationInput` (278).
- `src/shared/tool-classification.ts` — per-tool flags: `network`, `web`, `delimited`, `browser`, `parallel`. `parallel` is what decides whether several calls in one assistant message run at the same time: the agent loop goes sequential for the whole batch if any call in it is sequential (`pi-agent-core@1.8.0` `dist/agent-loop.js:375`), and `src/runtime/index.ts:1383` maps the flag onto `executionMode`. Twelve tools carry it (nine that were already listed locally in the runtime, plus `read_source`, `workspace_read`, `projects`); `tests/tool-parallel.test.ts` pins the set. The autonomy gate runs inside each call's own `execute` (`guard`, `src/runtime/index.ts:827`), so a batch cannot carry a call past a check it would have met alone.
- `src/shared/autonomy.ts` — the gate every tool call passes through: `classificationOf` maps each tool to `unattended`, `owner` or `never`; `decideToolCall` takes the turn's kind (`interactive`, `owner-scheduled`, `initiative`): the first two may call an owner tool, the third runs `unattended` tools and otherwise needs an approval naming this action and this target, unspent and unexpired, and refuses `never` regardless; `targetOf` reads what a call acts on from its own arguments, and a call that names no target cannot be approved. Applied once, in `runTool` (`src/runtime/index.ts`), before the tool's implementation runs. An initiative turn asks the approval store first through the `approvals` port (`approvalFor`): a granted approval for this action and target is spent on this call, and with no grant a card is raised so the owner can answer. `src/server/autonomy.ts` re-exports it for the server callers, because the runtime may not import from the server layer.
- `src/shared/tool-paths.ts` — `pathsFromArguments` keeps at most 10 path-shaped strings from a call's arguments and drops anything that looks like a secret or a blob; `src/server/tool-usage.ts` stores them in `tool_usage.paths`, so what a call touched survives without keeping the arguments.
- Free-tier declarations: on a free-tier endpoint a tool is declared with names, types, enums and required lists and no parameter prose, and the whole declared block stays under 4,000 characters, with `mute_tool_search`, `send_message`, `read`, `write`, `edit` and `bash` the only ones declared up front (#474); the card type is declared once instead of every card field (#476).
- `src/providers/pi/index.ts` — `toolExposure` decides direct or deferred once, and that one answer drives both the declaration and the prompt line, so the prompt cannot name a tool the request omits. The browser tool is declared to the model as `nod_browser` (`index.ts:897`) while the registry key stays `browser`.
- `src/shared/json-schema.ts` — `providerToolSchema` normalizes outgoing tool schemas for strict providers; `src/shared/tool-rejection.ts` reads a refused tool's name out of the provider's own sentence so the turn can recover.
- `src/shared/tool-declaration.ts`, `src/shared/tool-offers.ts`, `src/shared/tool-result-trim.ts` — declaration shape, offers, result trimming.
- `src/providers/pi/index.ts:951` — registers `mute_tool_search` from `createToolSearchExtension`, hides oversized declarations, returns the loaded names, and returns each namespace's guide once; in compact mode it loads one tool at a time.
- `src/providers/pi/index.ts:867-916` — decides eager versus deferred per tool, and whether deferral is on at all (off when a task has an explicit tool limit).
- `src/server/tool-usage.ts` — `tool_usage` table: tool name plus argument and result character counts, 7-day retention, used to choose the always-on set.
- `src/server/code-graph.ts`, `src/server/code-graph-tool.ts`, `src/server/code-map.ts` — the `code_graph` tool, and `code-map.ts`, which builds a token-budgeted one-line-per-file repository map from the code graph tables.

**Tables.** `tool_usage`; `code_graph_roots`, `code_graph_files`, `code_graph_symbols`, `code_graph_edges`.

**Gaps.** Tool definitions are one 500-line object literal mixing schema and long prose, and that prose is the only documentation several tools have. Deferral lives in the provider, not the registry, so the registry cannot say which tools a given turn will see, and the name the model sees can differ from the registry key (`nod_browser` for `browser`). `tool_usage` keeps counts only, so the always-on set cannot be reconstructed after 7 days.

### Skills library

The procedural half of the tool surface: 205 guides under `src/runtime/skills/<name>/SKILL.md`, from `browser-qa` and `code-review` to `shopping`, `restaurant-booking`, `ecommerce-operations`, `travel`, `mute`, `overnight-metric`, and the 76 gbrain and 24 starnet folders ported on 2026-12-09. Four are always listed (`coreSkills`: `connected-apps`, `schedules-and-watches`, `artifacts`, `video-links`); the rest are reachable by name through `skills list` and `skills read`. `scripts/skill-catalog.ts` prints the count and every name this build loads, so the number can be recomputed instead of quoted. Each has frontmatter `name` and `description` and may link references inside its own folder (for example `src/runtime/skills/shopping/SKILL.md` links `references/after-purchase.md`).

- `src/providers/pi/skills.ts` — `createSkillLibrary(directory, excluded)`: reads every skill directory, refuses a file outside its folder or a non-Markdown file, loads through `loadSkills` from `@earendil-works/pi-coding-agent`, and throws on duplicate names or a second root that shadows a core skill.
- `src/runtime/prompt.ts` — lists `coreSkills` (`connected-apps`, `schedules-and-watches`, `artifacts`, `video-links`) always and tells the agent to call `skills list` and `skills read` for the rest.
- `src/runtime/tools.ts:476` — the `skills` tool (`list`, `read`, and `save`/`patch` for learned skills).
- `src/server/learned-skills.ts` — learned skills written at runtime, kept in owner memory rather than in this folder.
- `src/providers/docker/workspace-scripts.txt` — the 30 scripts the guides tell the agent to run by absolute path, and the only ones the workspace image installs; `scripts/check-guide-scripts.mjs` (part of `pnpm lint`) fails when a guide names a script the image does not ship or the list carries one no guide uses. It reports `30 scripts, 200 guides, in step`.

**Gaps.** Script references are now checked; the prose is not. A guide can still describe behaviour the tool no longer has, and `check-capabilities.mjs` validates capability declarations, not the guides' claims.

**Loaded-tool bookkeeping (new this pass).** `src/providers/pi/loaded-tools.ts` remembers which deferred tools a session has already loaded (`rememberLoadedTools` `:13`, `loadedToolsFor` `:25`, `forgetLoadedTools` `:29`), so a later turn does not re-search for a tool the session already holds. `src/runtime/tools.ts` adds `toolGuidance(name)`, which returns the guide line for one tool by name.

**Site reads without a browser (new this pass, #705).** A new tool `site_read` (`src/runtime/tools.ts`) answers a read from an installed site list instead of driving a page: the port is `src/ports/site-reads.ts` (`SiteReadRequest`, `SiteReadResult`, `SiteOperation`, `SiteReads`) and the adapter is `src/providers/api-anything.ts`, which runs the installed `api-anything` package in a child process with a clean environment and local-only mode, refuses a site or operation the package's own `sites/` directory does not declare, refuses any operation not marked read-only, and caps a result at 8,000 characters. Its state lives under the app's data directory. Wired in `src/server/composition.ts`; tests in `tests/site-reads.test.ts`.

---

## 7. Model providers, routing and the free tier

**What it does.** Turns the owner's model connections plus a free provider chain into one agent, with fallbacks and per-provider quota learning.

**Files**

- `src/providers/pi/` — 18 files, 6648 lines. `index.ts` (1671) `createPiAgent` (498) builds the session, tool loadout, guidelines and retries; `models.ts` (1566) the model catalog and connection resolution; `memory-curator.ts` (493); `fallback.ts` (326); `compression.ts` (161); `sandbox.ts` (325); `traces.ts` (416); `usage.ts`, `checkpoint.ts`, `context.ts`, `context-output.ts`, `skills.ts`, `audio*.ts`, `bash-timeout.ts`.
- `src/server/models.ts` — 1966 lines. `createModelService` (324), input schemas (`modelSelectionInput`, `modelRouteInput`, `modelBackupsInput`), key and endpoint handling; routes `/api/models*` (connections, keys, endpoints, oauth, routes, selection, backups, training acknowledgement).
- `src/server/model-store.ts` — `createDatabaseModelStore` (45); tables `model_connections`, `model_settings`.
- `src/shared/model-defaults.ts`, `src/shared/models.ts`, `src/shared/model-quota.ts`, `src/shared/model-keys.ts`, `src/shared/tier-routing.ts`, `src/shared/provider-limits.ts` — defaults (`agentModels`, `memoryModels`), pricing, quota and tier rules.
- `src/server/free-tier/providers.ts` — `freeTierChain`: `freellmapi` (optional sidecar, model `auto`), `gemini` (`gemini-2.5-flash`, `optIn: true`, `trainsOnPrompts: true`), then two rows on the one Groq key — `groq-20b` (`openai/gpt-oss-20b`) first, then `groq` (`openai/gpt-oss-120b`), each **10 RPM and 100 RPD per model, 8,000 TPM and 200,000 TPD**, read from the Groq console on 2026-12-14 (not the 30 RPM and 1,000 RPD a 2026-12-07 note recorded) — then `pollinations` (keyless), `ollama`. The 20b row is first because on 2026-12-15 the 120b row had 8 requests left with a 22-hour reset while 20b held 99 and answered in 0.22 s, and the pool refills at one request per 14.4 minutes rather than at midnight, so the model with headroom answers first and the shallow one is the second road (#779). OpenRouter and Cloudflare Workers AI are deliberately absent, with the reason in the file.
- `src/server/free-tier/router.ts` — 422 lines. Cooldowns: `AUTH_COOLDOWN_MS` 15 min, `RETIRED_MS` 24 h, `FAILURE_COOLDOWN_MS` 30 s, `TIMEOUT_COOLDOWN_MS` 60 s, `QUOTA_COOLDOWN_MS` 60 s, `BILLING_COOLDOWN_MS` 6 h; `FailureReason = quota | auth | billing | server | network | retired`; per-key state.
- `src/server/free-tier/gateway.ts` — `registerFreeTierGateway` (160), `ATTEMPT_TIMEOUT_MS` 8000, `PROBE_INTERVAL_MS` 15 min, `REQUEST_SIZE_LIMIT` 15500, `oversizedRequest`, `sanitizeAnswer`, `/api/free-tier/status`. The inbound ceiling (`inboundCeiling`) is the lowest `requestChars` among the roads that carry a turn (`carriesTurn` is false on `pollinations`), because fitting an inbound turn to the keyless road's measured 27 characters trimmed every real turn and then refused it before a keyed provider was asked (#1040).
- `src/server/free-tier/state-store.ts` — memory and Postgres stores; tables `free_tier_usage`, `free_tier_probe`, `free_tier_state`.
- `src/server/free-tier/fallback.ts` — `silentFallbackModels`.
- `src/shared/model-quota.ts` — `modelFailureReason`, `modelFailureAdvice`, `statedRetryWindowMs` (reads a provider's stated retry window from its own text) and `maxStatedHoldMs = 90_000`.
- `src/shared/free-tier.ts` — the compact tool schema used on the free route.
- `src/providers/openai/`, `src/providers/openrouter/` — compatible endpoints. `src/providers/composio/` — connected apps. `src/providers/chat-sdk/` — Telegram and WhatsApp transport. One adapter each: `n8n`, `public-web`, `filesystem`, `environment`, `desktop`, `discovered`, `typescript`, `coding-cli`, `docker`, `agent-browser`, `container-browser`, `keychain`, `local-voice`, `local-tts`, `elevenlabs`, `telephony`, `otlp`, `posthog`. Shared helpers: `google-flights.ts`, `app-files.ts`, `raster-image.ts`, `process.ts`, `command-process.ts`, `child-script.ts`, `model-error.ts`, `attribution.ts`.

**Gaps.** The free chain's quota numbers are documented estimates (`docs/free-tier-measurements.md`); the router learns real ceilings only from observed 429s. GitHub Models was dropped from the chain because GitHub retired its inference API on 2026-07-30 (comment in `providers.ts`). Gemini is opt-in because unpaid Gemini may train on prompts. `package.json` overrides `@huggingface/transformers>onnxruntime-node` to `stubs/empty-onnx-runtime`, so the Node ONNX runtime is a stub. `unverified`: which providers are reachable in desktop mode only.

**One request body, one place (2026-12-16, after the anchor).** `src/shared/provider-request.ts` holds `providerRequestExtras` and `finalProviderBody`: the gateway calls it before it sends, in the outbound `fetch` of `src/server/free-tier/gateway.ts`, and `src/providers/pi/models.ts` wraps `runtime.streamSimple` once at runtime creation and calls it through `onPayload`, so the road that holds the key finalizes its body the same way. Before this, the extras lived only in `free-tier/providers.ts` and the keyed road sent none of them: measured 2026-12-15 on `openai/gpt-oss-20b`, 80 of 80 and then 512 of 512 completion tokens with empty content, against 64 tokens with content when `reasoning_effort: low` was sent. `providers.ts` still carries a `requestExtras` field, now sourced from that table.

**Every runtime, not only the one that remembered (2026-12-17).** `finalProviderBody` drops an empty `tools` array, and it had two call sites: the gateway's outbound fetch and the runtime built in `createPiModelRuntime`. Two other roads build a bare `ModelRuntime` of their own, the memory curator (`src/providers/pi/memory-curator.ts:176`) and the no-access turn road (`src/providers/pi/index.ts:788`), and neither was wrapped, so their bodies skipped the rule. Measured on soak leg `50070073378`: at 14:00:48 the memory-review call sent `tools: []` to `text.pollinations.ai`, which answers that shape with 400 `Invalid model or alias: "openai/gpt-6-luna:classic"`, and the refusal read as our bad model name for the rest of the leg. A direct A/B against the same endpoint the same day: the same request without the field is a 200, with `tools: []` it is that 400. The wrapper is now exported as `finalizeProviderBodies` (`src/providers/pi/models.ts:1587`) and applied at all three creation sites, guarded by a `WeakSet` so a caller that passes its own runtime is wrapped once.

**Free-tier streaming and pacing (new this pass).** `src/server/free-tier/gateway.ts` now relays a provider stream instead of buffering it: `relayStream` (`:159`) turns each SSE line into at most one line out, holds the tail so a text delta is never split, and rewrites the provider model name to the alias (default `mute`) so the upstream model does not leak; `:134` `FREE_TIER_MODEL = 'free-tier'`; `keyedRetryRoute` (`:328`) retries the keyed providers that sit above the keyless one, in the owner's order, inside `KEYED_RETRY_BUDGET_MS`; `noRouteBody` (`:45`) is the refusal shape. Pacing lives in `src/server/request-log.ts:519-525`: `paceInterval(hasAlternative)` returns `minimumProviderIntervalMs = 1_500` when another provider can serve and `soleProviderIntervalMs = 45_000` when the host is the only one (`src/server/request-queue.ts:17` and `:27`, with the 2026-12-09 measurement in the comment: a 200, a 3,000 and a 12,000 character request all answered 402 `FREE_LIMIT` one reply every 45 seconds per IP); `serialHosts` is `['text.pollinations.ai']` (`:10`) and `retryBackoffMs = [2_000, 5_000]` (`:41`). A free-tier turn is capped at one model call since 2026-12-14: `src/providers/pi/turn-calls.ts:14` `defaultFreeTierTurnCalls = 1`, `turnCallCap` `:16` (keyed providers are unlimited, `MUTE_FREE_TIER_TURN_CALLS` can raise it), `stopsAtCap` `:26`, `cappedReply` `:31`. The budget is enforced per attempt in `src/shared/turn-budget.ts` (see the block below).

**Local craft bridge and the browser driver switch (new this pass).** `src/server/craft-bridge.ts` starts craft-anything as a local MCP server on `127.0.0.1:8420/mcp` (`craftBridgePort` `:7`, `craftBridgeEndpoint` `:10`) and exposes only seven named tools (`craftBridgeTools` `:19`: open, capture, screenshot, pixel compare, brief write, list toolsets, enable toolset); a tool that runs code or writes to disk is not on the list, so the model never sees it even though the server runs with `--allow-run`. It is wired into `src/server/discovered-connections.ts:31`. Separately, `BROWSER_CONTAINER=local` now actually selects a driver: `src/server/composition.ts` asks `browserComputerFor`, and the bridge path comes from `MUTE_BRIDGE_PATH` instead of a hardcoded `/app` (#662, `762f60b43`); `src/shared/browser-budget.ts:5` (`browserSessionBudget`) feeds both the container config and `src/server/lanes.ts:16`.

**Owner's free-tier choice and per-turn usage (new this pass).** `src/server/free-tier-choice.ts:11` (`storedFreeTier`) reads the owner's stored choice of free-tier provider and is wired at `src/server/composition.ts:208`. `src/server/turn-usage.ts` carries a turn's tokens through `AsyncLocalStorage` (`withinTurnUsage` `:18`, `addTurnUsage` `:23`, `turnUsage` `:35`), filled at `src/server/request-log.ts:721` and read at `src/server/thread.ts:3090` and `:3431`.

**First-token gate (new this pass, #716).** `src/server/request-log.ts` holds a streamed response until its first event arrives: `firstTokenLimitMs = 8_000`, `firstTokenRetries = 1`, and `firstEventWithin(...)` racing the stream against a timer. A provider that took the request and then went quiet is retried once and then left for another provider, instead of leaving the screen empty for the whole wait; a related fix guards the stream the request asked for rather than the header the provider sent.

**Two free-tier fixes after the morning pass (2026-12-13 12:17, `c42b26331`).** `src/server/free-tier-choice.ts` now brings its own table: `ready()` awaits `accounts.initialize()` (which is `CREATE TABLE IF NOT EXISTS`) before the read, because the model service loads its connections before the account store is initialised, so on a fresh database the first read met `42P01` and reported "no choice" on an install whose owner had made one. `src/server/request-log.ts` counts a bare JSON event as well as a `data:`-prefixed one: the free tier streams both, and a parser that only accepted the prefix logged `out_chars=0` on every answer and left the first-token guard blind to the first token.

**What one free turn actually costs, and the files no upstream merge can touch (2026-12-14).** Two measured facts, reported by the owner from a live keyless run on this build and not re-measured in this pass:

- **A turn has to cost exactly one model call.** The free provider allows about 100 replies a day per IP, and it counts a bookkeeping reply the same as an answer. One call a turn is 100 turns a day; nine calls a turn is 100 / 9, so eleven turns a day. That arithmetic is the whole reason the invariant exists: memory selection and summarisation are not free, they are turns the owner loses. As of this anchor the code enforces it: `defaultFreeTierTurnCalls = 1` (`src/providers/pi/turn-calls.ts:14`) and the counter in `src/shared/turn-budget.ts` throws on the second attempt. Until 2026-12-14 the constant said three and the cap was only consulted when a message came back asking for a tool, so a failing call never counted: a measured keyless turn made eight calls against a cap of one (`src/shared/turn-budget.ts:8-11`).
- **A free reply is capped at 1,500 tokens and the provider guarantees no uptime.** A long answer is cut short by the provider, not slowed down, so a truncated answer is a product limit and not a truncation bug to chase. Nothing in this tree enforces that cap; it is the provider's ceiling.

**Where the call budget lives (2026-12-15).** The number is `turnCallCap` (`src/providers/pi/turn-calls.ts:16`): infinite for a keyed provider, `MUTE_FREE_TIER_TURN_CALLS` or the default 1 for the free tier. The enforcement is `src/shared/turn-budget.ts`: `turnCallBudget(cap)` (`:39`) hands back a `calls` counter and a `spend()` that increments and throws `TurnCallCapExceeded` (`:13`) once the count passes the cap. **Correction 2026-12-15:** this line said `:31` until #792 added the limit note to the same file; the function moved to `:39`. The claim was right when written and is wrong now. It is spent in exactly one place, the `runtime.streamSimple` wrapper in `src/providers/pi/index.ts:905-909`, because that is where every attempt leaves: a retry, a fallback and an internal call all pass through it, so none of them can slip past the number. The reason it had to move there is in the file's own comment (`:8-11`): with the cap at one, a measured keyless turn still spent eight calls, because the cap was only consulted when a message came back asking for a tool and a failed call never asks.

**A saved job's own budget (2026-12-20).** A turn's cap is per turn, so a job that outlives its turns started every turn with a fresh allowance and had no ceiling of its own. `src/shared/job-budget.ts` holds the decision and nothing else: `jobCap({budget,spent,poolRemaining})` returns the smaller of the job's own remainder and the day's pool, with `stop` naming which limit ran out (`none|job|pool`), and `JobBudgetSpent` is the error the owner reads, worded so a job that used its calls reads as waiting rather than broken. `src/server/job-calls.ts` holds the count: `job_calls(owner_id,task_id,turn_id,at)` with indexes on `(owner_id,at)` and `(task_id)`, `claim(turnId)` is one `INSERT ... SELECT ... RETURNING id` that lands only while the job is under `tasks.call_budget` and the day is under `dailyCallLimit - ownerCallFloor` (100 - 20), `remaining(turnId)` reads `turns.task_id` with the budget and the spent count in one round trip, and `spentFor(taskId)` counts a job. The reservation is the insert, not an update afterwards, for the same reason `admit()` in `src/server/initiative-slice.ts:76` is: two callers must not both see the last slot. `tasks.call_budget` defaults to 3 (`src/server/tasks.ts`, the `ALTER TABLE` block). `turnCallCap` takes the job's remaining calls as its fourth argument (`src/providers/pi/turn-calls.ts`); the third stays `toolTurn`, which is what picks the free-tier tool allowance. `src/providers/pi/index.ts` reads `remaining()` once per turn and reserves a call in the `streamSimple` wrapper before every attempt, so the count and the reservation are the same act. `src/server/composition.ts` builds `createJobCalls` next to the agent and passes it. `tests/job-calls.test.ts` pins the pure decision, the single-statement claim, and that a spent job names its own limit.

**The answer has its own lane (2026-12-15).** `src/shared/request-priority.ts` holds `requestPurpose`, an `AsyncLocalStorage<'answer' | 'internal'>` (`:14`), with `asAnswer(work)` (`:22`) marking the answer's lane and `currentPurpose()` (`:17`) defaulting to `internal` so unmarked work can never take the answer's place. **The rule, stated plainly: internal work never takes the answer's place.** A memory select, a summary, a review or any bookkeeping call yields to the answer on a shared provider slot, because the answer is the product and the rest is optional work.

It is a queue rule rather than a call-site rule on purpose: a fourth internal caller added later inherits it. The first use is summarisation, gated at `src/providers/pi/index.ts:923` by `summarisesOnRequest(history, currentPurpose())`, so the answer request never summarises first while internal requests still compact a long history.

**Where provider cooling is recorded (2026-12-15).** All of it is state in `src/server/free-tier/router.ts`. `KeyState` (`:64`) is one (provider, model, key) triple and carries the minute and day counters, the token counters, `cooldownUntil`, `lastStatus` and `lastReason` (one of `quota`, `auth`, `billing`, `server`, `network`, `retired`, `:61`). `RouterState` (`:78`) adds two maps beside the keys: `retired` (`${provider}|${model}` out of the chain) and `accounts` (`:89`, every key of one account skipped, because a 402 that names no budget is a fact about the account and not about the one key string that was tried). `rateLimitWait` (`:348`) decides how long a 402 cools: a body that names missing credit stays a billing failure, a rate-limit body cools for the wait it states (`bodyWaitMs`), then `retryAfterMs`, and a keyless provider's daily cap waits for `nextUtcMidnight` (`:363`) rather than a minute, because retrying a door that opens at midnight once per turn all day is the failure mode that rule exists to stop. `recordOutcome` (`:373`) is where an attempt is written: a 429 is a quota event that cools only that key and leaves the provider's other keys usable, and a success clears the cooldown and the account's (`:383-384`).

**Permanent constraint: five of these files are Mute's own.** `request-queue.ts`, `request-ceiling.ts`, `request-budget.ts`, `lanes.ts` and `browser-budget.ts` do not exist in the upstream tree at all (`n8n-io/nod` main, 2,018 paths, checked 2026-12-14), so no upstream merge can move the 16,000-character ceiling or the 45-second pacing. Anything upstream that looks like it overlaps them is a coincidence of naming, not a conflict to resolve. The numbers that do live here are Mute's: `REQUEST_HARD_LIMIT = 16_000` and `requestTargetShare = 0.92` (`src/shared/request-ceiling.ts:10,19`), used by `fitRequest` and `compactRequest` (`src/server/request-log.ts:161,411`), and the separate `REQUEST_SIZE_LIMIT = 15_500` the free-tier gateway trims to (`src/server/free-tier/gateway.ts:144,152`, `request-log.ts:33`), which #764 derived the trim target from.

**The free-tier row calls our own gateway now (#728, 2026-12-14).** `src/server/models.ts` adds `freeTierEndpoint(origin)`, which resolves to `/v1/free-tier` on this server's own origin (corrected 2026-12-17: this line said `/v1/free-tier/chat/completions` until today, which was wrong in a way that costs a turn. `freeTierEndpoint` (`src/server/models.ts:342-347`) returns the base only, because the provider composer appends `/chat/completions` itself, and the full-path version produced `/chat/completions/chat/completions` and a 404 on every free-tier turn. See §25 for the defaults that still name the provider), and `freeTierDefinition(baseUrl)` takes that address instead of the provider's. The comment states why: calling the provider directly skipped everything the gateway does with a request, namely the provider chain, the per-request fit check, the keyed retry and the training-policy gate, so an owner who marked a turn as carrying his content was decided by whichever provider the row named rather than by that gate. The `[call]` line in `src/server/request-log.ts` also carries the call's end time now, so a refusal can be lined up with the turn that paid for it instead of counted somewhere in a leg.

**Free-tier budget and account cooldown (2026-12-14).** The router now counts one request budget per turn, clears the daily cap at midnight (`now - entry.dayStart >= 86_400_000`, `src/server/free-tier/router.ts:188-190`) and reports a wait the owner can read (#755). A 402 is a fact about the account, not about one key string, so a spent account cools every key it owns (`router.ts:197`, #756). The gateway is named as a base URL rather than a full endpoint (#747), and the free tier is offered beside a stored key instead of replacing it (#757).

**What a refused turn says, and what a retry may do (2026-12-15, #791, #792, #794, #795).** Four rules, each at a different layer, each with the measurement that put it there.

- **A thinking model is asked for low effort (#791).** Both Groq rows and the `nvidia` row resolve their extras from one table (`src/shared/provider-request.ts:22`, through `requestExtrasFor` at `src/server/free-tier/providers.ts:142` and `:94`), and the body is finalized by `finalProviderBody` at the gateway (`src/server/free-tier/gateway.ts:899`) and at the runtime's own send (`src/providers/pi/models.ts:1229`). The comment at `:136-140` records why: on that model with that key, six calls returned `completion_tokens` 80 of 80 and then 512 of 512 with empty content, and the same question at `reasoning_effort: low` came back in 64 tokens with content, twice.
- **A rate limit names itself (#792).** `src/shared/provider-limit.ts` keeps the last refusal (`noteProviderLimit` `:20`, `providerLimits` `:25`, `limitSince(baseline)` `:30`) and `limitMessage` (`:36`) turns it into "The provider <provider> refused with 429 (rate limit) on <model>, and that is why this turn could not finish", plus the wait it asked for. Before this, a turn that hit Groq's 429 four times in twenty-three seconds told the owner "This turn made 2 model calls and the free tier allows 1", which named the cap instead of the cause.
- **A retry never lands inside a wait the provider named (#794).** `src/shared/provider-wait.ts` reads the number out of the provider's own words (`durationMs` `:14` handles "7.5s", "1m30s", "2 minutes", a bare number; `namedWaitMs` `:30` only reads the phrases a provider uses for its own pacing) and `mayRetryAfterFailure` (`:44`) refuses a retry while a named wait stands.
- **A one-call turn gets no retry at all (#795).** `retrySettingsFor({ singleCall, hasBackups })` (`provider-wait.ts:59`) returns `maxRetries: 0` when the turn may make one call, and leaves every other shape exactly as it was. The reason is in `src/providers/pi/index.ts`: a retry is the second call, so a retried one-call turn ends on the cap instead of on the provider's own reason.

**Resolved 2026-12-16 (#806): one place decides what a provider request carries.** The open risk recorded here on 2026-12-15 (the body assembled at three layers that did not know about each other) is closed for the fields the provider needs, and the shape that closed it is worth stating exactly, because "one place" is easy to over-read:

- **One table.** `providerRequestExtras` (`src/shared/provider-request.ts:22`) is keyed by the provider's own model id and holds two entries: `openai/gpt-oss-20b` gets `reasoning_effort: 'low'`, `nvidia/nemotron-3.5-lightning-30b-a3b` gets `chat_template_kwargs: { enable_thinking: false }`.
- **One function.** `finalProviderBody(body, model)` (`:39-54`) copies the body, fills each extra only when the caller left that key undefined, and returns it. `requestExtrasFor(model)` (`:31`) is the single lookup.
- **Two call sites, by design.** Both roads to a provider finalize through that function: the free-tier gateway before it sends (`src/server/free-tier/gateway.ts:899`) and the runtime's own send (`src/providers/pi/models.ts:1229`). A road that skips it sends none of the extras, which is why the function's own comment says so.
- **What moved out.** `src/server/free-tier/providers.ts` no longer holds those values; it imports `requestExtrasFor(...)` at `:94` and `:142`. **Correction 2026-12-15 entry:** that block said the rows "carry `requestExtras`" at `:141`; they now resolve it from the shared table, and the Groq line moved to `:142`. The claim was right when written and is wrong now.
- **What is still separate, on purpose.** Sizing and fitting (`src/server/request-log.ts`), the answer lane (`src/shared/request-priority.ts`) and the retry policy (`src/shared/provider-wait.ts`) are not body contents; they act on a request after or around it. So the correct reading is: one place decides what the request carries, and three other layers decide how big it may be, when it may run, and whether it may be retried.

---

## 8. Container browser and computer use

**What it does.** Runs Chromium in its own container, drives it from the server over a socket, streams a live view, and hands the page to the owner when a step needs them.

**Files**

- `compose.yaml` — services `postgres`, `browser` (from `Dockerfile.browser`), `workspace` and `workspace-network` (from `Dockerfile.workspace`), and optional `freellmapi` behind a profile.
- `Dockerfile.browser` — bundles the bridge and worker with esbuild, installs Chromium, Xvfb, xdotool, ffmpeg and fonts, runs `node /app/worker.mjs` as `node`; `/data` is the only writable volume.
- `src/providers/container-browser/` — 1993 lines. `protocol.ts` (361): typed request and response union, `browserSocketPath = '/data/control.sock'`, caps of 17 MB per response, 12 MB per image and 4 MB per transfer, and the credential and card inputs. `client.ts` (965) `createBridgeComputer` (54). `worker.ts` (502) `startContainerBrowserWorker`. `bridge.ts` (94) `runBrowserBridge`. `index.ts` (53) `createContainerBrowserComputer`, which spawns `docker exec -i --user node mute-browser node /app/bridge.mjs`. Also `config.ts`, `chromium.sh`, `xvfb.sh`.
- `src/providers/agent-browser/` — `index.ts` `createAgentBrowserComputer` (256) with idle-session eviction (`evictIdleMs`, default 5 minutes), a live-session cap (`maxLiveSessions`, default unlimited), restart on a dead session, plus `devtools.ts`, `network.ts`, `live-pacing.ts`, `browser-watch.ts`, `screens.ts`, `downloads.ts`, `daemon-contract.ts`, `credentials.ts`, `live-activity.ts` and `tab-recovery.ts`.
- `src/providers/container-browser/config.ts` — `containerBrowserOptions`: on a host with under 2 GB of constrained memory it caps live browser sessions at 2 and evicts idle ones after 15 s.
- `src/server/browser-neko.ts` — `nekoViewerUrl`, `nekoControlTtlMs = 30_000`, `createBrowserControl`, `registerBrowserNeko` (49).
- `src/server/browser-live.ts` — `liveBrowserEnabled`, `registerBrowserLive` (19).
- `src/server/integration-browser.ts`, `src/server/integration-browser-hosted.ts` — app and OAuth sign-in inside the browser, plus the hosted notice page.
- `src/server/computer-use.ts` — 1096 lines, `/api/computer-use*`, keep-out list, permissions; desktop only.
- `src/server/local-files.ts` — 886 lines, `/api/local-files/keep-out`; desktop only.
- `src/runtime/browser-run.ts` — 882 lines, multi-step scripting behind `browser_run`.
- `src/server/lanes.ts` — the `browser` lane cap, applied through `laneComputer` and `laneAgent`.
- `src/web/pages/browser.tsx`, `src/web/components/browser-live.tsx`, `browser-handoff.tsx`, `browser-screen.tsx` — live view and handoff.

**Wiring.** `createDefaultAdapters` builds `createContainerBrowserComputer({ dataRoot })` (composition 587) and passes it to `createAgentRuntime` as the `Computer`. The server exposes `/api/browser`, `/api/browser/screen`, `/api/browser/live`, `/api/browser/neko`, and the `/api/browser-handoff/*` routes that stream frames to the owner and take input back.

**Gaps.** In `compose.yaml` the browser service is `read_only`, `cap_drop: [ALL]`, `mem_limit: ${MUTE_BROWSER_MEMORY:-1536m}`, `cpus: ${MUTE_BROWSER_CPUS:-6}` and `shm_size: 1g`, and the workspace service carries `mem_limit: ${MUTE_WORKSPACE_MEMORY:-2048m}`. `pnpm start` replaces both ceilings with an eighth of the memory the Docker daemon reports (`scripts/host-limits.ts`: 1 GB on an 8 GB daemon, 2 GB on 16 GB, never above the 8g default), which is what makes `containerBrowserOptions` see a container under 2 GiB on a small host and cap live sessions there; a direct `docker compose up` gets 1536m for the browser, which is under 2 GiB, so the session cap is on by default there too, and a bigger machine raises the variable. A heavy page fails inside the container with no server-side signal beyond a bridge timeout. Idle eviction means a session can be gone between two steps, and the recovery is a restart rather than a resumed page. `deployment/neko/` is a separate live-view path; its relationship to `browser-neko.ts` is `unverified`.

**Browser restarts are counted (new this pass).** `src/providers/agent-browser/restarts.ts` records a restart by step (`recordBrowserRestart` `:12`) and exposes the tally (`browserRestartStats` `:19`, `resetBrowserRestartStats` `:23`), so a browser that keeps dying is visible as a number rather than as a slow turn.

**One browser profile per project (new this pass, #707).** The container browser now takes `projectOf?(threadId)` through `src/providers/container-browser/index.ts`, `client.ts`, `protocol.ts` and `worker.ts`, so two projects never share a cookie jar even inside one thread. `tests/browser-project-profile.test.ts` proves the isolation by what each browser can see, and `tests/browser-parallel.acceptance.test.ts` measures the parallel case.

**Per-project browsers are the default (2026-12-22).** `perProjectSetting` in `src/providers/agent-browser/index.ts` reads `MUTE_BROWSER_PER_PROJECT` once and treats only `0`, `false`, `off` or `no` as off; `containerBrowserOptions` passes the answer to the computer. `scopeOf` keys a project's profile by the project and leaves a thread with no project on the owner's profile, so a chat keeps the owner's sign-ins. `seedProfile` copies the owner's profile into a project's profile the first time that project opens a browser, staging it under `<scope>.seeding` and leaving out Chromium's `Singleton*`, `DevToolsActivePort` and `lockfile`, so an existing install keeps its sign-ins and a failed copy is retried. The owner launch closes its own daemon session instead of `close --all`, which used to end every project's browser in the namespace. `tests/browser-project-profile.test.ts` covers the default, the copy and the owner launch; six of its nine tests fail on the previous default.

**Per-project mode reaches the computer (2026-12-14).** The per-project browser mode is passed to the computer as an option (#744) on top of the per-project profile (#707), so a project's browser is chosen by the project rather than by the thread.

---

## 9. Vault

**What it does.** Stores site logins, cards and personal data sealed at rest, fills them into the browser without returning the value to the model, and records every use.

**Files**

- `src/server/vault.ts` — 1312 lines. `createVault` (482) with `registerRoutes` (1149); tables `vault_entries`, `vault_cards`, `vault_key_check`; `sealedDataExists`, `checkedKeyStore`, `VaultError`; origin matching (`pageOrigin`, `credentialOrigin`, `credentialOrigins`, `credentialDomain`, `sameCredentialDomain`, `matchCredentialEntries`); `sealCredential` and `openCredential`; routes `/api/vault`, `/api/vault/:id`, `/:id/details`, `/:id/password`, `/:id/card-number`, `/:id/icon`, `/api/vault/import`.
- `src/server/vault-crypto.ts` — `sealVaultValue` and `openVaultValue` with an AAD binding.
- `src/server/vault-access.ts` — `createVaultAccess` (46), table `vault_activity` (audit trail), `/api/vault/activity`.
- `src/server/vault-use.ts` — `createVaultUses` (69), table `vault_uses`, `captureSecureEntry`, `VaultUseError`.
- `src/server/vault-app-grants.ts` — `createAppGrantVault` (11), table `vault_app_grants`.
- `src/server/payments.ts` — `vault_payments` table, `/api/payment-requests/*`.
- `src/providers/keychain/key-store.ts` — `CredentialKeyStore` (macOS Keychain, or `MUTE_VAULT_KEY`).
- `src/providers/container-browser/protocol.ts:94,123` — `browserCredentialInput` and `browserCardInput`, the only path a secret takes into a page.
- `src/web/pages/vault.tsx`, `src/web/components/vault-*.tsx` — the vault UI.

**Contract** (verified in code and in AGENTS.md). No tool returns a stored secret: the model asks for a fill and the browser container receives the value directly. Card numbers never enter a prompt.

**Gaps.** The key comes from `MUTE_VAULT_KEY` or the Keychain, and `checkedKeyStore` verifies it against `vault_key_check`, so a lost key means unreadable entries and there is no re-key path in this code. `unverified`: import paths beyond `/api/vault/import`.

---

## 10. Schedules and background work

**What it does.** Fires owner-authored schedules as turns, runs saved tasks, decides whether a change is worth interrupting the owner for, and caps concurrency by lane.

**Files**

- `src/server/schedules.ts` — 1480 lines. `createSchedules` (247) with `registerRoutes` (1410); tables `schedules`, `schedule_runs`; `kind` is `once` or `recurring` (five-field cron) with `time_zone`, `next_run_at`, `job_id` (the pg-boss scheduler, `scheduler: boss` at composition 1253), `authority` jsonb holding the owner words that allowed it, `baseline_observation`, `watch` and `watch_marker`, `model`, `skipped`. A run enqueues a turn through `enqueueTurn` (411). Routes `/api/schedules*`, `/api/schedule-runs`.
- `src/server/proactivity.ts` — 1706 lines. `createProactivity` (238); `evidenceChanged` (131), `notificationGate` (155), `MaterialChange`; tables `proactive_issues`, `proactive_closures`, `proactive_sources`, `proactive_evidence`; `/api/prepared/:id`.
- `src/server/tasks.ts` — 1248 lines. `createTasks` (177), table `tasks`; `/api/tasks*` (commands, model, schedule-draft, stop). `taskChecks` runs inside `drainThread`.
- `src/server/schedule-ideas.ts` — `schedule_ideas` table, `/api/schedules/ideas`.
- `src/server/lanes.ts` — `laneNames = ['browser','live_call','model']`, `laneCaps` from the environment, `createLanes` (42), table `lane_slots`, `laneComputer`, `laneAgent`, `liveCallLane`.
- `src/server/work-admission.ts` — `registerWorkAdmission` (135), the admission hook described in §2.
- `src/server/awake.ts`, `src/providers/keep-awake.ts` — the keep-awake window.
- `src/server/procedure-curator.ts` — the background `procedure-curate` queue.
- `src/server/thread.ts:175` — the single `PgBoss` instance every queue shares.
- `src/web/pages/tasks.tsx`, `tasks-board.tsx`, `prepared.tsx` — scheduled and prepared-work UI.

**Gaps.** All background work shares one pg-boss instance and one worker loop with `localConcurrency: 1`, so a slow schedule turn delays tasks queued on the same thread. `proactivity.ts` is the largest decision surface in the repository with no test named for it in the required set. `unverified`: the exact `laneCaps` defaults.

**Soak harness (new this pass, #713).** `scripts/soak.mjs` runs a long conversation in four legs against a live build (`plannedExchanges`, `answerFloor` 0.9, `threadIdFrom`), driven by `.github/workflows/soak.yml` and `soak-leg.yml` with a concurrency group per run. A leg is judged by the exchanges it planned rather than whether they answered, provider quota refusals count as blocked rather than failed, and an invalid measurement or a failed product fails the leg.

**The soak picks the free tier before it runs (2026-12-13).** `scripts/soak.mjs` calls `chooseFreeTier()` first, which posts the owner's stored choice through the same route the UI uses, so a soak leg measures the free tier the install is actually configured for instead of whatever the default was.

---

## 11. Desktop app

**What it does.** Electron shell that runs the same server locally with its own Postgres, tray, notifications and updates, and is the only path to local files and computer use.

**Files**

- `desktop/package.json` — `main: main/main.mjs`, Electron 44, `agent-desktop` for computer use, `@electron/packager`, `@electron/fuses`.
- `desktop/main/main.mjs` — the Electron main process.
  **The engine is built into one file at packaging time (2026-12-22).** `desktop/main/engine.mjs` used to register tsx and import `src/server/index.ts`, so every launch spent its first seconds turning TypeScript into JavaScript. Measured on a single core: 2,683 ms of a 3,121 ms boot to ready, 86% of it; the same tree built into `src/server/index.bundle.mjs` by `desktop/scripts/build-engine.mjs` (esbuild, `packages: 'external'`, sourcemap) boots in 1,875 ms. `desktop/scripts/build-app.mjs` builds it before copying the source, `desktop/scripts/engine-source.mjs` ships the map, and a development checkout with no bundle keeps the transform. `desktop/test/engine-entry.test.mjs` pins the order.
- `desktop/main/` — 27 files: `lifecycle.mjs`, `settings.mjs`, `notifications.mjs`, tray assets, `updates.mjs`, `windows-update.mjs`, `flatpak-update.mjs`, `login-item.mjs`, `system-awake.mjs`, `system-certificates.mjs`, `computer-helper.mjs`, `computer-overlay.mjs`, `artifact-files.mjs`, `artifact-file-handlers.mjs`, `downloads.mjs`, `session-bus.mjs`, `chat-read-cursors.mjs`, `app-links.mjs`, `app-preferences.mjs`, `analytics.mjs`, `feedback-client.mjs`, `feedback.mjs`, `engine.mjs`, `chromium-fetch.mjs`, `mac-encryption.mjs`.
- `desktop/runtime/index.mjs` — prepares and spawns the runtime: asset download and verify, Postgres binaries, data directory, guest configuration. A low-memory tier for hosts at or under 8 GB shrinks the private computer to 2560 MiB, its tmpfs to 256m and its guest memory to 1g, and has its own failure text when compressed memory cannot start.
- `desktop/runtime/database.mjs`, `guest-config.mjs`, `assets.mjs`, `windows.mjs`, `windows-guest.py`, `protect-profile.ps1`, `Dockerfile.windows`, `wsl-docker_windows.go` — database moves, sandboxed guest config, asset download (`assets.mjs` chooses the address and verifies the bytes, `windows.mjs` asks it for the pack), Windows and WSL paths.
- `desktop/preload/index.cjs`, `desktop/preload/engine.cjs` — the preload bridge.
- `desktop/ui/index.html`, `setup.tsx`, `feedback.tsx` — setup and feedback windows.
- `desktop/scripts/` — `build-app.mjs`, `build-ui.mjs`, `build-linux.mjs`, `build-windows.mjs`, `prepare-runtime.mjs`, `prepare-windows-runtime.mjs`, `patch-osx-sign.mjs`, `postgres-binaries.mjs`, `runtime-inputs.mjs`.
- `desktop/flatpak/`, `desktop/rpm/`, `desktop/release.json`, `desktop/CHANGELOG.md` — packaging and release metadata.
- `desktop/test/` — runtime assets, notifications, settings, Linux release and repo.
- `src/ports/desktop.ts`, `src/providers/desktop.ts` — the server-side port and adapter.
- `src/shared/desktop-startup.ts` — startup state shared with the UI.

**One place chooses the runtime download address (2026-12-20).** `desktop/runtime/assets.mjs` exports `downloadAsset({url, bytes})`: when the manifest's byte count is larger than one release asset (`RUNTIME_PART_BYTES`, 1.6 GB) it asks for `…tar.gz.part1`, `.part2` and joins them, a 404 from the parts falls through to the whole file, and every failure carries `total` and `parts`. `downloadVerified` adds the stall watchdog, the progress reporting and the sha256 refusal on top. `downloadRuntime` (the desktop path) and the Windows first-run path in `windows.mjs` both go through them now; before this, `windows.mjs` had its own download that asked only for `mute-Runtime-win32-x64.tar.gz`, which no release publishes because the 3.0 GB pack ships as `.part1` and `.part2`, so the first run failed with a 404 while the parts sat beside it. `resumableDownload` also awaits its first response: the 404 used to be thrown from inside the stream, after the caller had been handed one, so no caller could fall back from it.

**The engine's own lines are kept (new this pass).** `desktop/main/engine-log.mjs` takes the engine utility process's stdout and stderr, keeps the lines that carry a provider fact (`[call]`, `[calls]`, `[free-tier]`, `[toolblock]`), redacts anything credential-shaped, and appends them to `profiles/local/logs/engine.log`, trimmed to its newest half past 256 KB. `desktop/main/main.mjs` wires it where it used to call `child.stdout?.resume()`, so the lines the request log prints (`src/server/request-log.ts:668`, which carries `status=`) survive a packaged run instead of being drained. `release-verify.yml` uploads `reply.txt` beside the log paths. Diagnostics only: no turn reads this file, and `desktop/test/engine-log.test.mjs` pins what is kept, what is dropped, what is redacted and the size bound.

**Wiring** (verified). `src/server/index.ts` reads `MUTE_DESKTOP` through `config.ts`, which validates the loopback host, an absolute data root and a 43+ character `MUTE_DESKTOP_AUTH_TOKEN`. The server receives its environment from the parent over `parentPort` (`nod-runtime`) and posts `mute-ready` with the listening port. `src/server/computer-readiness.ts` reports readiness, and `/api/desktop/status` exposes it.

**Gaps.** There is no signing identity of this project's own: desktop builds are published for Windows x64 and unsigned, `install.ps1` installs one after checking every file against the SHA-256 hashes in its release manifest, and `install.sh` refuses a macOS download it cannot verify (`DEFERRED-WORK.md`). The release guide `AGENTS.md:22` and `desktop/README.md:7` name, `docs/src/content/docs/contribute/desktop-releases.mdx`, and the notes script it describes, `scripts/release-notes.mjs`, are both in the repository now; the release broker and the workflow helpers are `deployment/release/desktop-releases.mjs` and `.github/scripts/desktop-release*.mjs`. Product strings say Mute (`productName: "Mute"`); the identifiers still say nod (`mute://open`, `dev.mute.vault`).

---

## 12. Web UI

**What it does.** One React 19 single-page app that talks only to `/api`, with a sidebar shell, lazy pages, and a versioned onboarding flow.

**Files**

- `src/host/main.tsx`, `src/web/main.tsx`, `src/web/app.tsx` — composition root, the web layer's surface, and its shell. The route switch runs on `path`: `/` Chat, `/apps`, `/browser`, `/channels`, `/memory`, `/templates`, `/tasks` (Scheduled), `/usage`, `/vault`, `/onboarding`, prepared-work pages by id, settings through `isSettingsPage` and `settingsSections` in `src/web/components/account-settings.tsx`, else "This page isn't here." The command palette combines navigation, `featureList` and task templates.
- `src/web/pages/` — `chat.tsx`, `tasks.tsx`, `tasks-board.tsx`, `apps.tsx`, `channels.tsx`, `usage.tsx`, `vault.tsx`, `browser.tsx`, `templates.tsx`, `memory.tsx`, `privacy.tsx`, `prepared.tsx`, `payment.tsx`, `features.tsx`, `schedule.tsx`.
- `src/web/pages/onboarding/` — `index.tsx` (flow and the `screens` map), `frame.tsx`, `motion.tsx`, `storage.ts`, and `steps/`: `welcome`, `email`, `about`, `brain`, `notifications`, `privacy`, `join`, plus `desktop-preferences`, `connection-preview`, `personal-connection`.
- `src/shared/onboarding.ts` — `onboardingSteps = ['welcome','email','about','brain','notifications','privacy','join']`, `onboardingVersion = 5`, and the profile option lists.
- `src/web/components/` — 120+ files. Chat and message surfaces (`message.tsx`, `composer.tsx`, `presentation-*.tsx`, `attachment-*.tsx`); settings (`account-settings.tsx`, `rules-settings.tsx`, `models.tsx`, `voice-settings.tsx`, `computer-use-settings.tsx`, `desktop-settings.tsx`); apps (`app-*.tsx`, `integration-card.tsx`, `manual-mcp-dialog.tsx`); vault (`vault-*.tsx`); browser (`browser-live.tsx`, `browser-handoff.tsx`, `browser-screen.tsx`); tasks and schedules (`task-stack.tsx`, `schedule-run.tsx`, `schedule-ideas.tsx`); plus `sidebar.tsx`, `command-palette.tsx`, `ui.tsx`.
- `src/web/hooks/` — `use-app-state`, `use-models`, `use-page-data`, `use-session`, `use-browser-state`, `use-channel-settings`, `use-push-to-talk`, `use-voice-recorder`, `use-chat-unread`, `use-phone`, `use-analytics-view`, `use-browser-notifications`, `use-browser-time-zone`.
- `src/web/lib/` — `api.ts`, `app-events.ts`, `page-data-cache.ts`, `session.ts`, `streams.ts`, `chat-*.ts`, `composer-*.ts`, `markdown.ts`, `schedules.ts`, `task-templates.ts`, `desktop.ts`, `analytics*.ts`, `feedback-*.ts`, `memory-import.ts`.
- `src/shared/app-pages.json` — the page list the agent may link to (`/`, `/tasks`, `/apps`, `/channels`, `/usage`, `/vault`, `/settings`, and `/settings/{notifications,models,voice,memory,computer-use,privacy}`), read through `src/shared/app-links.ts`.
- `src/web/pages/features.tsx` — `visibleFeatures`, used by the palette and the features page.
- `vite.config.ts`, `index.html` — the build.

**Onboarding wiring** (verified). Steps come from `src/shared/onboarding.ts`; `src/web/pages/onboarding/index.tsx` maps each step to a component and persists the current step through `storage.ts`. The server side is `/api/onboarding/profile` and `/api/onboarding/updates-email` (`onboarding-profile.ts`), `/api/onboarding/suggestions` (`onboarding-suggestions.ts`, table `onboarding_suggestions`), and `/api/account/welcome` and `/api/account/survey-seen` (`account.ts`).

**Gaps.** `app.tsx` routes by a chain of `path === '...'` comparisons plus a fallback, so a new page needs three edits (lazy import, render branch, and `app-pages.json` for agent links). Settings pages come from `account-settings.tsx` rather than `pages/`, and several pages keep CSS as a sibling file rather than one system. `unverified`: which pages are reachable in desktop mode.

**Composer notices and the usage view (new this pass).** `src/shared/composer-notice.ts` decides what the composer says when a send is blocked (`blockedSendNotice` `:11`) and when no provider is set (`noProviderNotice` `:7`), used at `src/web/pages/chat.tsx:30`; `src/web/lib/turn-usage-view.ts` and `src/web/components/turn-usage-summary.tsx` render the per-turn usage on the usage page (`src/web/pages/usage.tsx:41`).

---

## 13. Surrounding subsystems

**Apps and integrations.** `src/apps/` holds one folder per app (`automation`, `context7`, `designlang`, `github`, `linear`, `notion`, `parallel-search`, `qontext`, `reach`; `api-anything` was renamed to `reach` this pass, five files moved unchanged) and contains no code: 33 JSON manifests (`plugin.json`, `mcp.json`, `io.mute.mute/app.json`, `io.mute.mute/contract.json`) plus icons and 3 Markdown notes, validated by `scripts/check-apps.ts` and `scripts/check-capabilities.mjs` and executed by the server and Composio. Server side: `src/server/integrations.ts` (3112 lines; `app_connections`, `app_setup_links`, `app_setup_completions`, `integration_events`), `app-catalog.ts`, `app-access.ts`, `app-reads.ts`, `app-requests.ts`, `integration-files.ts`, `integration-result.ts`, `integration-identity.ts` (`integration_identities`), `discovered-connections.ts` (1974 lines; `discovered_connections`, `discovered_connection_proposals`), `integration-browser.ts`, `integration-browser-hosted.ts`. `src/providers/composio/` executes connected tools.
**Which accounts are natively connected, and how.** Two mechanisms, both API-level. Composio OAuth toolkits: `src/providers/composio/integrations.ts:25-33` names `gmail`, `googlecalendar`, `googledrive`, `googlesheets`, `googledocs`, `slack`, `outlook`; the `apps` tool (`src/runtime/tools.ts:709`) calls one action with its exact schema and account, and `app_connections` (`src/server/integrations.ts:235`) holds the OAuth state, account email, inbox cursor and watch fields. MCP servers with a stored credential: each `src/apps/*/io.mute.mute/app.json` declares `connection.type` and `authentication` — `github`, `context7` and `parallel-search` on `bearer`, `linear`, `notion`, `qontext` and `automation` on `oauth2`; GitHub's manifest sends a fine-grained PAT to `api.githubcopilot.com` only (`src/apps/github/mcp.json:3-8`) and states that OAuth is not offered because each host app must register its own GitHub App. `connectedTools` (`src/runtime/tools.ts:1379`) turns each server tool into a deferred tool whose call is `CONNECTED_MCP_CALL`, and `createDiscoveredTransport` (`src/providers/discovered/remote.ts:430`) is the MCP SDK streamable-HTTP/SSE client, wired in `src/server/composition.ts:1623`. `api-anything` and `designlang` are CLI apps keyed by env. `sign_in` (`src/runtime/tools.ts:668`) is the browser path only for a site with no app connection: it types a saved Vault login on the current origin without showing it to the model, handles OTP, else hands the page to the owner. Read at `77d2a473d` (2026-12-09), later than this section's anchor.

**Trust and approvals.** `src/server/trust.ts` (502) is the single check every action goes through. It reads `trust-basis.ts` (272, `evaluateTrustBasis` and valid sources), `owner-instructions.ts` (381, saved and scheduled instruction revisions), `trust-review.ts`, `permission-rules.ts` (166, table `permission_rules`, `/api/rules*`), `approvals.ts` (1275, table `approvals`), `gates.ts` (252, `GateRefusal` and `honestyGate`), `trust-dimensions.ts`, `trust-facts.ts`, and the `trust-jev*.ts` justified-effect variants. Money: `ledger.ts` (`model_usage`, `app_actions`, `spending_limits`, `preparation_reservations`, `/api/trust*`, `/api/usage/work`), `payments.ts` (`vault_payments`), `approval-targets.ts`, `action-presentation.ts`. Shared shapes live in `src/shared/trust.ts`, `trust-gate.ts` and `permission-rules.ts`.

**Channels.** `src/server/channels.ts` (2206 lines; `channel_inbox`, `channel_outbox`, `/api/channels`, `/api/webhooks/:provider`), `channel-settings.ts` (764, `channel_settings`, `/api/channel-settings*`), `channel-session.ts` (`channel_sessions`, `channel_session_keys`), `channel-text.ts`, `channel-media.ts`, the `chat-sdk` provider (`channel_poll_offsets`), the `telephony` provider, `voice-call.ts`, `voice-call-service.ts`, `receptionist.ts`, `phone-offer.ts`.

**Artifacts and files.** `src/server/artifacts.ts` (475, `artifacts` table, `/api/artifacts/:id`), `object-storage.ts` (`private_objects`), the `share_file` tool, `src/shared/files.ts`, the `attachment-*` components.

**Code graph.** `src/server/code-graph.ts` (934) builds the `code_graph_*` tables; `code-graph-tool.ts` exposes the `code_graph` tool; `code-map.ts` ranks files by importer count and exported symbols inside a token budget. Documentation: `docs/src/content/docs/how-it-works/code-graph.md`.

**Self-improvement.** `src/server/self-improvement.ts` (290; `self_build_briefs`, `self_evaluations`, `self_updates`), `self-review.ts`, `fix-loop/signature.ts`, `src/runtime/typed-check.ts`, `src/runtime/landed-check.ts`.

**Upstream.** `docs/upstream-sync.md` is the ledger of what Mute took from `n8n-io/nod`, what it left and why, so nobody re-reads the same upstream commit twice. `scripts/upstream-sync.sh` prints how far behind upstream Mute is; the ledger's last count (upstream main `0355691a`, 2026-12-07) was 210 commits behind and 650 ahead from a merge base at `4178ac0f`, with 265 of the 387 touched files also changed here, which is why the ledger takes commits rather than merging upstream.

**Task review and verification.** `src/server/project-review.ts` reads a finish note with `reviewWork`: a sentence claiming completion (added, fixed, merged, …) with no file, commit, test or link named is a defect, and a note that says nothing is a defect too. `reviewFinish` writes the defects as a `reflection`, reopens the item at higher priority, and stops after `reviewLimit` 2 attempts. `src/server/task-review.ts` runs the same check for every task: `taskVerdict` returns `done`, `needs-work` or `failed` from the defect count, `taskReviewLimit` 2 and `taskReviewWindowMs` 30 minutes, so a task cannot reopen forever. `src/server/task-verify.ts` is the part that is not words: it stats each path the note names (missing, or older than the task's start minus 5 minutes), checks each 7-40 character hex id with `git cat-file -e` when the workspace is a repository, and re-runs a claimed test command with a 120 s timeout, over at most 10 paths and 5 commits. Wired in `composition.ts` as `verifyClaimsForTask` (1380), passed into `reviewTaskClose` (1509, and again at 1731).

**Measured numbers and proof.** `docs/measure.md` is a table of runs from a GitHub Actions workflow (`.github/measure/baselines.json`, `handle-probe.mjs`): boot to ready, idle RSS after five minutes, task peak RAM and CPU, errors per run. Its first rows measured a development server, whose 1.1 GB idle is the Vite bundler; production rows measure 270,360 KB (264 MB) idle and 4,022 ms to ready. `docs/proof.md` applies the same rule to build health, with the command for every number. `docs/project.md` and `docs/capability-inventory.md` state what exists, what is partial and what is missing, each with the number that proves it. `scripts/check-local.mjs` (`pnpm check:local`) prints a count for every step including zero, so a killed process cannot read as a pass.

**The real first reply is in the table now.** `scripts/record-real-turn.mjs` reads the `report.json` the live-turn job already writes, takes the first turn's `firstSeenMs` and `settledMs`, counts the turns that were real answers, and appends one row under a `## Real turns` heading in `docs/measure.md` naming the provider and the model, so a keyed run cannot be read as the keyless one. `live-turn.yml` runs it after the evidence is sanitized and commits through `scripts/commit-and-push.ts` with the same retry the measure workflow uses; the job's permissions move from `contents: read` to `contents: write` for that one push. A run whose turns were not answers is recorded as `0 of 3` rather than left out. Measured on the live-turn artifact of run 50777380347 (main `020ac47d`, google, gemini-3-pro): 3231 ms to the first painted bubble, 3 of 3 answered. `tests/record-real-turn.test.ts` pins the row, the heading, the no-turn refusal and the no-duplicate case.

**A ceiling that has stopped protecting (new this pass, #1029).** `scripts/ceiling-drift.mjs` reads `docs/measure.md` and `.github/measure/baselines.json`, takes the last three rows per mode and warns when a ceiling sits above twice the highest of them, naming the mode, the ceiling key, its value, the three rows and a suggested re-derivation; it never rewrites a ceiling. Three rows minimum, silent below that and silent when the rows are near their ceilings. `.github/workflows/measure.yml` runs it in one step after the step that says a ceiling was passed, on `always()`, so it needs nothing from the run itself. `tests/ceiling-drift.test.ts` pins when it speaks and when it stays quiet, including the one-row and two-row cases. Nothing in `src` imports it: it is a script and a CI step, outside the runtime path. Its first reading, 2026-12-21: production `ready_ms_max` is 10,600 against a highest of 4,035 in the last three rows (3,020, 4,035, 3,019), so a regression from 3 s to 9 s would still pass; the number is named and left alone.

**Analytics, traces and privacy.** `analytics.ts` (504), `analytics-events.ts` (582), `analytics-settings.ts`, `analytics-connections.ts`, `conversation-analytics.ts`, `task-classification.ts` (`analytics_task_categories`), `traces.ts`, `turn-traces.ts` (`model_call_traces`, `/api/traces`), `redaction.ts` (324), `redaction-spans.ts`, `privacy.ts`, `keep-out.ts`, `unrestricted.ts` (`MUTE_UNRESTRICTED`), and the `posthog` and `otlp` providers.

**Live translation: interfaces and session objects exist, wiring does not (new this pass).** `src/ports/translator.ts` defines the capability; `src/server/live-translator.ts:46` (`createLiveTranslator`) drives it, `src/server/live-session.ts:47` (`createLiveSession`) holds one live session over a `Translator`, and `src/server/live-transcript-feed.ts:35` (`createTranscriptFeed`) publishes the transcript. None of the three is imported anywhere else in `src`, so no route reaches them today. What is wired is the mode itself: `src/server/translator-mode.ts` (defaults at `:26`, routes registered at `src/server/composition.ts:3491`) with a `translator_mode` column on `preferences` (`src/server/db.ts:249`). `account-sessions.ts` (`createAccountSessions`, `withAccountLock`) is wired from `src/server/composition.ts:89` and serialises work per account.

**Live translation: the whole chain, read end to end on 2026-12-11 (corrects the 2026-12-10 entry twice over).** The entry path is `src/server/app.ts:510-523` (`mountLiveTranscription`), which builds the engine from `src/server/translator.ts:38` (`createTranslator`) over `src/server/translation-engines.ts` (free-tier chain at `translationPath` `/v1/free-tier/chat/completions`, `translationTemperature` 0.1, `translationMaxTokens` 512, and a prompt that forbids commentary) and passes the stored mode from `src/server/translator-mode.ts`. Inside the session, `src/server/live-transcription.ts:167` creates `createLiveSession` (`src/server/live-session.ts:47`), which starts `createLiveTranslator` (`live-session.ts:54`, defined at `src/server/live-translator.ts:46`) for the active direction and switches direction with `turnTo` (`:78`); `src/server/live-transcript-feed.ts:35` (`createTranscriptFeed`) segments the incoming text before it is pushed (`live-transcription.ts:177`). So all three files are live, not dead: they are the session plumbing, and `translator.ts` plus `translation-engines.ts` are the engine they call. Importers confirmed this pass: `live-transcription.ts:14-15`, plus `tests/live-translator-direction.test.ts:5`, `tests/live-translator-loop.test.ts:5` and `tests/transcript-feed.test.ts:5`.

**Backup, skill runs and app identity (new this pass).** `src/server/backup.ts` defines one archive: the database as SQL, the owner's directories (`backedUpDirectories` `:16`: artifacts, workspaces, sessions, pi, feedback-logs, integration-identity), a manifest with row counts and a sha256, and `excludedEntries` `:26` keeping `vault`, `access-key` and `trace-key` out on purpose; the CLI is `scripts/backup.ts`. `src/server/skill-runs.ts:8` records each skill run with its source (`library` or `learned`), called from `src/server/skill-outcomes.ts:3` and `composition.ts:228`. `src/shared/app-identity.ts` (`isSelfApp`) stops the agent from driving its own UI, used in `src/server/computer-use.ts:9`. `src/server/dev-passthrough.ts:10` (`reachesApp`) decides whether a dev URL reaches the app, used in `src/server/index.ts:15`. A new local driver lives in `src/providers/local-workspace/index.ts`.

**On-device translation (new this pass).** `src/providers/local-translate/` is the on-device half of the live translator, wired at `src/server/composition.ts:105`: `createLocalTranslation` (`index.ts:62`) runs the quantized model `opus-mt-en-ar-quantized` (`index.ts:21`) through ONNX Runtime borrowed from local TTS (`index.ts:9`), with `engine.ts` (`opusMtEnAr`, `translateLine`), `models.ts` (`ensureModels`, `MODEL_BYTES`, `modelDirectory`) and `tokenizer.ts` (`createTokenizer`). The model is fetched on first use, verified against a checksum and reported while it downloads (112 MB), and the provider answers only the direction it was trained for (`supports`); other pairs go to the free-tier chain. `src/server/translator.ts:16` also turns spelled-out numbers into digits (`digitsForNumberWords`, `src/server/number-words.ts:93`) before a line is translated.

**Artifact capture (#702).** `src/server/artifact-capture.ts` decides what counts as a deliverable a user should find later: `captureLimit = 20`, a noise-directory set (`.cache`, `.git`, `logs`, `node_modules`, `temp`, `tmp`, `__pycache__`, `dist`, `build`) and an intermediate-extension set, called from `src/server/thread.ts` after a task turn.

**Artifact versions (new this pass, #699).** `src/server/artifacts.ts` keeps a history in `artifact_versions` (created at `src/server/db.ts:235`): `artifactVersionLimit = 20`, sources `upload` / `publish` / `store` / `restore`, a per-version storage path of the form `<id>.<version>`, and `artifactVersionView`; rows past the limit are deleted (`artifacts.ts:183-184`).

**The capability catalog caught up (2026-12-13).** `docs/capabilities/catalog.json` now holds 51 capabilities: `Site reads` was added with its own page at `docs/capabilities/site-reads.md` (#714), which closes the gap recorded here on 2026-12-12 when the site reader landed without a catalog entry.

**Two assistants no longer answer each other (2026-12-14).** `src/providers/chat-sdk/whatsapp.ts` and `src/server/channels.ts` stop two assistants replying to each other in a WhatsApp thread (#745); the port change is in `src/ports/messaging.ts`.

**The measure harness reports one thing on stdout (#796).** `.github/measure/run.sh` now puts the ceiling verdict on stdout and nothing else, so the workflow's step output can be read as a verdict rather than as the tail of a log. The baselines it compares against live in `.github/measure/baselines.json`.

**The measure table says one word (2026-12-15/16, #801-#805).** `docs/measure.md` now carries a Verdict column with exactly one of six words — `pass`, `fail`, `unmeasured-quota`, `unmeasured-over-budget`, `unmeasured-no-key`, `unmeasured-unknown` — so a row written today and a row written next month say the same thing. Development rows reach the table and measure their own task peak, because a ceiling nothing can ever be measured against protects nothing; the older rows were backfilled to `unmeasured-unknown`. The harness is `.github/measure/run.sh` with baselines in `.github/measure/baselines.json`, and it runs the task phase for development as well as production.

**The merge tool is in the repo now (2026-12-17).** `scripts/merge-pr.ts` merges a pull request by number from the command line (`--pr`, `--sha`, `--token-file`), takes the commit subject from the PR title, and refuses a head marker, so a merge made by a script reads like a merge made by a person.

**A tag is a trigger, so the tag is checked before it is pushed (2026-12-20).** `scripts/verify-release-tag.ts` takes `--version` and `--sha`, prints which workflows a `verify/mute-v<version>` push starts, refuses a tag that would start `windows-build.yml` — the release build — and moves the tag only when given `--push`. The two patterns sit one keystroke apart, `mute-v*` and `verify/mute-v*`, and a tag pushed under the wrong name started a 3 GB release build nobody asked for. `tests/verify-release-tag.test.ts` pins each name to the workflow it really starts. The repository root holds no `.sh` or `.py` file of its own: `tests/repository-root.test.ts` fails when one appears, because thirteen hand-written scripts there rewrote tracked files in place, one of them `scripts/lib/browser-driver.mjs`, with no pull request reviewing the change.

---

## 14. Database table index

Every table is created by `CREATE TABLE IF NOT EXISTS` in the module that owns it. There is no migration directory, so the schema is the union of those statements. The set is 75 tables as of 2026-12-17 (the four new ones are `initiative_actions`, `initiative_candidates`, `initiative_calls` and `initiative_sweeps`), and was 71 as of 2026-12-12 (`rg -o "CREATE TABLE IF NOT EXISTS [a-z_]+" src`); the newest is `artifact_versions` (`src/server/db.ts:235`).

| Table                                                                                                                                                                                                                  | Owner                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `threads`, `turns`, `messages`, `turn_events`, `artifacts`, `approvals`, `card_offers`, `card_interactions`, `permission_rules`, `preferences`, `tool_usage`, `audio_messages`, `feedback_drafts`, `model_call_traces` | `src/server/db.ts`                     |
| `project_memory`                                                                                                                                                                                                       | `src/server/project-memory.ts`         |
| `lane_slots`                                                                                                                                                                                                           | `src/server/lanes.ts`                  |
| `nod_locks`                                                                                                                                                                                                            | `src/server/locks.ts`                  |
| `private_objects`                                                                                                                                                                                                      | `src/server/object-storage.ts`         |
| `account_settings`                                                                                                                                                                                                     | `src/server/account-store.ts`          |
| `channel_inbox`, `channel_outbox`                                                                                                                                                                                      | `src/server/channels.ts`               |
| `channel_sessions`, `channel_session_keys`                                                                                                                                                                             | `src/server/channel-session.ts`        |
| `channel_settings`                                                                                                                                                                                                     | `src/server/channel-settings.ts`       |
| `channel_poll_offsets`                                                                                                                                                                                                 | `src/providers/chat-sdk/index.ts`      |
| `chat_verification_questions`, `chat_verification_submissions`                                                                                                                                                         | `src/server/chat-verification.ts`      |
| `code_graph_roots`, `code_graph_files`, `code_graph_symbols`, `code_graph_edges`                                                                                                                                       | `src/server/code-graph.ts`             |
| `discovered_connections`, `discovered_connection_proposals`                                                                                                                                                            | `src/server/discovered-connections.ts` |
| `feedback_submissions`                                                                                                                                                                                                 | `src/server/feedback.ts`               |
| `free_tier_usage`, `free_tier_probe`, `free_tier_state`                                                                                                                                                                | `src/server/free-tier/state-store.ts`  |
| `integration_identities`                                                                                                                                                                                               | `src/server/integration-identity.ts`   |
| `app_connections`, `app_setup_links`, `app_setup_completions`, `integration_events`                                                                                                                                    | `src/server/integrations.ts`           |
| `lane_slots`                                                                                                                                                                                                           | `src/server/lanes.ts`                  |
| `model_usage`, `app_actions`, `spending_limits`, `preparation_reservations`                                                                                                                                            | `src/server/ledger.ts`                 |
| `loop_events`                                                                                                                                                                                                          | `src/server/loop-guard.ts`             |
| `model_connections`, `model_settings`                                                                                                                                                                                  | `src/server/model-store.ts`            |
| `onboarding_suggestions`                                                                                                                                                                                               | `src/server/onboarding-suggestions.ts` |
| `vault_payments`                                                                                                                                                                                                       | `src/server/payments.ts`               |
| `pending_tool_calls`                                                                                                                                                                                                   | `src/server/pending-calls.ts`          |
| `proactive_issues`, `proactive_closures`, `proactive_sources`, `proactive_evidence`                                                                                                                                    | `src/server/proactivity.ts`            |
| `project_memory`                                                                                                                                                                                                       | `src/server/project-memory.ts`         |
| `schedule_ideas`                                                                                                                                                                                                       | `src/server/schedule-ideas.ts`         |
| `schedules`, `schedule_runs`                                                                                                                                                                                           | `src/server/schedules.ts`              |
| `self_build_briefs`, `self_evaluations`, `self_updates`                                                                                                                                                                | `src/server/self-improvement.ts`       |
| `analytics_task_categories`                                                                                                                                                                                            | `src/server/task-classification.ts`    |
| `tasks`                                                                                                                                                                                                                | `src/server/tasks.ts`                  |
| `vault_entries`, `vault_cards`, `vault_key_check`                                                                                                                                                                      | `src/server/vault.ts`                  |
| `vault_activity`                                                                                                                                                                                                       | `src/server/vault-access.ts`           |
| `vault_app_grants`                                                                                                                                                                                                     | `src/server/vault-app-grants.ts`       |
| `vault_uses`                                                                                                                                                                                                           | `src/server/vault-use.ts`              |

---

## 15. Gaps, known-broken, and unverified

**Decided but not done** (`DEFERRED-WORK.md`, verified):

1. Finish the rename of the `NOD_*` env names. The application reads `MUTE_*` and still accepts `NOD_*` as a deprecated alias, one warning per old name (`src/shared/env-namespace.mjs`); the deployment layer (`compose.yaml`, the Dockerfiles, `deployment/self-host/`, `scripts/start.mjs`) still interpolates the old names.
2. The identifiers keep the old name and need their own migration: the `dev.mute.vault` Keychain item, the `mute-local-workspace` and `mute-browser` containers, `mute://open`, `dev.mute.desktop`, the `muteBuild.*` keys and the Linux RPM (`nod-linux-x64.rpm`).
3. Desktop releases: Windows x64 builds are published and unsigned, so `install.ps1` installs one on the strength of its SHA-256 hashes alone, `install.sh` refuses because it checks a macOS download against the certificate hash in `deployment/release/signing.txt` and that file stays empty until a signing identity exists, and the in-app updater refuses an unsigned build, so an update today means running the new installer. There is no macOS build yet.

**Measured 2026-12-16: six capabilities, and what the wall actually was.** Each was exercised through the app
on the free tier with a real fixture and its real output kept: a 623-byte PDF, a Word document, an MP3, an MP4,
a text edit, and a page fetch. All six failed at first, and the first reading of that was wrong in one place: the
PDF and the Word file did not need a key at all, and the product said they did.

**PDF and Word are fixed, and their own text comes back.** The extraction was always local
(`src/shared/pdf-text.ts`, `src/shared/docx-text.ts` over `node:zlib`, read before the request is built in
`src/runtime/document-text.ts`). Three things kept the text from arriving: the reader asked the store for an
image, so a PDF was refused as `unavailable`; the extracted text landed on `text` while the request builder reads
`documentText`; and `src/runtime/prompt.ts` told the model to answer `this needs a provider key in Settings`
whenever it could not answer without a tool, which is how a missing key got blamed for a file that was never
read. After the fixes the same two fixtures answer their own reference codes on the free tier: `QX-4417` in
4,176 ms and `ZK-8823` in 2,603 ms.

**What still needs a key or a model, and is not a reader defect:** audio transcription (`a provider key for the
transcription service`) and video (`a video-viewing tool`). The text edit failed on the one-call cap and a
`Tool choice is none` refusal from the fallback, which is the cap and not the file.

**The page fetch was the same shape as the PDF, and is read the same way (2026-12-16).** The reply said a page
needs a web-access provider key. Nothing about the page needed one: the reading is local markup extraction, and it
now happens before the request is built (`src/runtime/page-text.ts`, `src/shared/html-text.ts`) through the same
guarded fetch the link preview uses (`src/providers/public-web/page.ts`). It runs only on a tool-less turn, for the
reason the document read does: this tier declares no tools and one call a turn, so a page the model could only
open with a tool was a page it could not read at all. A page that still cannot be read now carries its own error,
and the request tells the model never to answer that a page needs a provider key.

A lesson worth keeping in this map: the first pass reported five of six as "needs a key" because the reply said
so. The reply said so because the prompt told it to. A capability verdict has to come from the code path that
failed, not from the sentence the model used to describe it.

**Structural gaps found while reading**

- `docs/src/content/docs/contribute/desktop-releases.mdx` is linked from `AGENTS.md:21`, `DEFERRED-WORK.md:13` and `desktop/README.md:7` but is not in the repository. All three links sit outside the Astro content tree, so the docs site build (which fails on a broken link) probably does not catch them; `unverified` whether any check does.
- No migrations: the schema is inline `CREATE TABLE IF NOT EXISTS` plus `ALTER TABLE ... IF NOT EXISTS` across about 30 modules, so a table's history lives only in git.
- `composition.ts` (3654 lines) and `thread.ts` (3626 lines) carry ordering and failure knowledge that no test names.
- The `docs/` site describes Mute. `docs/upstream.md` and `THIRD-PARTY-NOTICES.md` still name the upstream project, which is the attribution the licence requires.
- `tests/` is flat, 245 files, with no mapping from subsystem to test file.

**Not verified in this pass** (do not treat as true): proactivity thresholds and how often `proactivity.ts` interrupts; `deployment/neko/` versus `browser-neko.ts`; which providers are desktop only; the curator's per-turn cost; anything in `src/server/integrations.ts` beyond its routes and tables; the full body of `channels.ts`; every weight figure in §16 that is listed there as not measured.

- `src/server/orchestrator/` is a flag-gated subsystem with no caller: `orchestratorEnabled` is never called and `dispatch` is never imported, so the worker-isolation design (own workspace, own browser profile, tool allowlist) runs only in `tests/orchestrator.test.ts`.
- `src/server/live-session.ts`, `live-translator.ts` and `live-transcript-feed.ts` are imported by nothing, so the live translation path has objects and a port but no route.
- The orchestrator and the live session are the two places where this pass found code that reads as finished but is not on a path a user can reach; both are new since the previous anchor.

- Correction, 2026-12-11: an earlier version of this map called `src/server/live-session.ts`, `live-translator.ts` and `live-transcript-feed.ts` dead code. They are not. `src/server/live-transcription.ts:14-15` imports two of them, `live-session.ts:11` imports the third, and three test files import all three (`tests/live-translator-direction.test.ts`, `tests/live-translator-loop.test.ts`, `tests/transcript-feed.test.ts`). Nothing here is removable.
- `src/shared/model-ranking.ts` (and `src/shared/model-ranking.json`) has no importer in `src` or `scripts`; it is a table with no reader yet.
- `src/server/orchestrator/` is complete through the glue (`wire.ts`, `turns.ts`, `limits.ts`, `run.ts`, `slots.ts`) and has no caller in `src`: only tests import it, so the orchestrator still cannot run from a turn. Its ceiling is checked before a turn is enqueued, so a run can overshoot by the workers already in flight.

- The soak harness (`scripts/soak.mjs`, `.github/workflows/soak.yml`, `soak-leg.yml`) has no entry in `docs/capabilities/catalog.json`: it was touched 19 times in the 24 hours to 2026-12-13 and no capability names it. Same shape as the site reader before #714.
- The catalog's own taxonomy is uneven: 51 capabilities, 28 of them with a `spec`, across 17 distinct spec files. `Free-tier router` and `Browser`, two of the most-touched areas, have no spec at all.

- Correction trail on the six-capability block below: it was written by #810 as "six capabilities, no free-tier path" and corrected by #812 after #811. The corrected version is the one in this file now; the first reading was wrong for the PDF and the Word file, which never needed a key, and right for the other four. One detail the corrected block still carries from the first: the extraction is described as "over `node:zlib`", which is the Word file's path and not the PDF's (see §4).
- `src/shared/provider-request.ts` is the one place a provider request body is finalized, but it is not in the map's own §7 by name before this pass: the resolution block named it and the index row exists (`docs/code-map-index.md`), which is how the 2026-12-16 measurement found the gap between "the map says one place" and "the map names the file".

## 16. Weight

What each subsystem costs to carry. Source weight at `728f9baff` (2026-12-09), Node 22, no `node_modules`; the runtime numbers come from the measure workflow (§13) and are labelled as such.

**Totals** (`node scripts/code-stats.mjs . --json`, 2026-12-09 at `728f9baff`): 2,428 files, 583,283 lines. TypeScript 1,428 files and 408,075 lines; JavaScript 178 and 54,395; CSS 83 and 26,405; Markdown 510 and 47,840. Since yesterday's pass at `3f6d77fe`: +319 files and +38,347 lines, of which Markdown is +252 files and +27,975 lines (the 106 skill folders ported on 2026-12-09) and TypeScript +41 files and +5,230 lines.

| Area                 | Code files | Lines  | External packages imported |
| -------------------- | ---------- | ------ | -------------------------- |
| `src/server`         | 178        | 62,890 | 27                         |
| `src/web`            | 291        | 82,182 | 43                         |
| `src/providers`      | 98         | 27,869 | 28                         |
| `src/runtime`        | 15         | 6,700  | 2                          |
| `src/shared`         | 130        | 11,668 | 5                          |
| `src/ports`          | 34         | 2,307  | 1                          |
| `desktop`            | 66         | 39,856 | 20                         |
| `evals`              | 502        | 80,483 | 17                         |
| `src/apps`           | 0          | 0      | 0 (33 JSON manifests)      |
| `src/runtime/skills` | 369 (.md)  | 31,430 | none (prompt text)         |

The rows count code files only (`ts`, `tsx`, `mjs`, `cjs`, `js`, `jsx`, `css`) and the distinct external import roots across them; the skill guides get their own row because they are prompt text rather than code. The rule is written here so the next pass measures the same thing. These rows are not comparable with the earlier passes, which counted a narrower file set.

**Heaviest files.** `composition.ts` 3,746, `thread.ts` 3,714, `integrations.ts` 3,137, `tools.ts` 2,374, `runtime/index.ts` 2,232, `channels.ts` 2,207, `discovered-connections.ts` 1,974, `models.ts` 1,966, `proactivity.ts` 1,708, `ledger.ts` 1,607, `schedules.ts` 1,480, `vault.ts` 1,312, `app.ts` 1,302. This round `tools.ts` grew 292 lines, `composition.ts` 92 and `thread.ts` 72.

**Dependencies.** `node scripts/dep-audit.mjs --root .` reports `dependencies=50` against a budget of 60, with five heavy packages that must stay dynamic: `@whiskeysockets/baileys`, `agent-browser`, `typescript`, `@huggingface/transformers`, `onnxruntime-web`. `node scripts/lazy-load-check.mjs --root .` passes (672 files scanned, those five must stay dynamic). `perf-budgets.json` sets `depCount 60`, `depSizeMB 1800`, `serverLoadMs 15000`, `webDistMB 15`.

**Container ceilings.** `compose.yaml` on `main` defaults `mute-browser` and `mute-workspace` to `mem_limit: ${MUTE_BROWSER_MEMORY:-8g}` and `${MUTE_WORKSPACE_MEMORY:-8g}`, with `cpus` 6 and 4 and `shm_size` 1g for the browser, so a direct `docker compose up` hands each container the whole of an 8 GB machine and leaves the browser session cap off. Branch `fix/compose-default-memory` (`4c15fc34c`, unmerged at this anchor) lowers the two defaults to 1536m and 2048m; 1536m is under 2 GB, so the session cap follows from the default. `deployment/self-host/compose.yaml` sets its own: server 2g, browser 3g, workspace 2g. The difference between the local and the hosted defaults is deliberate, not drift: the local stack is sized for a developer machine of 8 GB or less and its browser ceiling turns the two-session mode on, while the hosted stack keeps 3 GB for a server the operator chose and the cap stays off there; nobody's hosting ceiling is lowered for them. `pnpm start` lowers each ceiling to an eighth of the daemon's memory through `scripts/host-limits.ts`, never raising it above 8g: 1 GB on an 8 GB daemon, 2 GB on 16 GB, 4 GB on 32 GB. The desktop low-memory tier (`desktop/runtime/index.mjs`) shrinks the private computer to 2560 MiB on hosts at or under 8 GB.

**Measured runtime weight.** Production server, from the `docs/measure.md` runs on a GitHub Actions runner (4 cores, 15.6 GB): boot to ready 4,022 ms, idle RSS after five minutes 270,360 KB (264 MB), task peak RAM 371,544 KB, task peak CPU 60.8, one `request_failed` per run. The development server measures 1,074,252 KB idle (1.05 GB) because it starts the Vite bundler and holds 326 file watchers, which is the number the owner saw; rows before 2026-12-08T15:44Z measured the development server and are not comparable.

**What loads on first paint.** `src/host/main.tsx` mounts the frame's shell around the web layer. `src/web/main.tsx` statically imports the app shell, theme, focus and session setup and four stylesheets. `src/web/app.tsx` has 35 static imports and 12 lazy pages; `./pages/chat` is eager, so the chat surface is in the first chunk.

**Not measured yet, and the command for each.** Install size: `pnpm install --frozen-lockfile` then `node scripts/dep-audit.mjs --root .` (size check is skipped without `node_modules`). Web bundle: `pnpm run build`, then compare `dist/web` with `webDistMB`. Server module load and cold start: `node scripts/perf-report.mjs --runs 3` and `node scripts/bench-startup.mjs --runs 5 -- node scripts/start.mjs --production`. Turn load under background work: `node scripts/turn-load.mjs` answers how long the owner waits for their own message while four background turns run, and how many turns fail on the provider's allowance; it needs a running server, so its numbers are `unverified` too.

**Weight at `5957fdd22` (2026-12-10, this pass).** `node scripts/code-stats.mjs . --json`: 2,601 files, 617,680 lines. TypeScript 1,513 files and 418,179 lines; JavaScript 208 and 71,733; Markdown 556 and 53,275; CSS 83 and 26,405; JSON 92 and 17,519; YAML 22 and 17,048. Since the previous pass at `728f9baff`: +173 files and +34,397 lines (+5.9%), of which TypeScript is +85 files and +10,104 lines. The largest new code file is `src/server/free-tier/gateway.ts` at +398 lines, and the biggest addition by file count is the `security-audit` guide pack under `src/runtime/skills/`. `node scripts/dep-audit.mjs --root .`: 50 dependencies, 52 dev dependencies; heavy deps that must stay lazy are `@whiskeysockets/baileys`, `agent-browser`, `typescript`, `@huggingface/transformers`, `onnxruntime-web`; `node_modules` is absent so the install-size check is skipped. `node scripts/lazy-load-check.mjs --root .`: 695 files scanned, all five heavy deps still dynamic. Still unmeasured, for the same reason as before: install size, web bundle size, cold server load (no `node_modules`, no build here).

**Weight at `762f60b43` (2026-12-11, this pass).** `node scripts/code-stats.mjs . --json`: 2,687 files, 632,660 lines. TypeScript 1,573 files and 426,353 lines; JavaScript 212 and 72,624; Markdown 559 and 53,446; CSS 83 and 26,405. Since yesterday at `5957fdd22`: +86 files and +14,980 lines (+2.4%), of which TypeScript is +60 files and +8,174 lines. The additions are spread over new server modules (reply review, request journal, craft bridge, backup, orchestrator run and slots, translation engines) rather than one file; nothing grew by more than about 290 lines in a single module. `node scripts/dep-audit.mjs --root .`: still 50 dependencies and 52 dev dependencies, the same five heavy deps must stay lazy; `node_modules` absent so install size is skipped. `node scripts/lazy-load-check.mjs --root .`: 714 files scanned (was 695), all five heavy deps still dynamic. Still unmeasured: install size, web bundle size, cold server load.

**Weight at `73f810a46` (2026-12-12, this pass).** `node scripts/code-stats.mjs . --json`: 2,714 files, 636,455 lines. TypeScript 1,598 files and 429,800 lines; JavaScript 213 and 72,697; Markdown 560 and 53,679; CSS 83 and 26,412. Since yesterday at `762f60b43`: +27 files and +3,795 lines (+0.6%), of which TypeScript is +25 files and +3,447 lines. The largest single addition is `src/providers/local-translate/` (four files: engine, models, tokenizer, index); the rest is the orchestrator glue and the artifact version history. `node scripts/dep-audit.mjs --root .`: still 50 dependencies and 52 dev dependencies, the same five heavy deps must stay lazy, `node_modules` absent so install size is skipped. `node scripts/lazy-load-check.mjs --root .`: 725 files scanned (was 714), all five heavy deps still dynamic. Still unmeasured: install size, web bundle size, cold server load.

**Weight at `db4f82e8a` (2026-12-12, second measurement the same day).** `node scripts/code-stats.mjs . --json`: 2,725 files, 637,949 lines; TypeScript 1,609 files and 431,184 lines. That is +11 files and +1,494 lines over the `73f810a46` measurement earlier the same day, from site reads, artifact capture and the logging fixes. `node scripts/lazy-load-check.mjs --root .`: 731 files scanned (was 725), all five heavy deps still dynamic. Dependencies unchanged at 50 and 52. Still unmeasured: install size, web bundle size, cold server load.

**Weight at `12687cb89` (2026-12-13, this pass).** `node scripts/code-stats.mjs . --json`: 2,740 files, 640,128 lines; TypeScript 1,620 files and 432,668 lines. Since the second measurement on 2026-12-12 (`db4f82e8a`): +15 files and +2,179 lines (+0.3%), of which TypeScript is +11 files and +1,484 lines. The additions are the soak harness, the dispatch cost reader, reply timing and turn scope. `node scripts/dep-audit.mjs --root .`: 50 dependencies, 52 dev dependencies, the same five heavy deps must stay lazy; `node_modules` absent so install size is skipped. `node scripts/lazy-load-check.mjs --root .`: 734 files scanned (was 731), all five heavy deps still dynamic. Tables stay at 71 and the guide library at 203. Still unmeasured: install size, web bundle size, cold server load.

**Weight at `7e3eef448` (2026-12-14, this pass).** `node scripts/code-stats.mjs . --json`: 2,740 files, 640,424 lines; TypeScript 1,620 files and 432,880 lines. Since yesterday at `cde8e5085`: no new files, +296 lines, all of it inside `models.ts`, `request-log.ts`, the soak harness and their tests. `node scripts/dep-audit.mjs --root .`: 50 dependencies, 52 dev dependencies, the same five heavy deps must stay lazy, `node_modules` absent so install size is skipped. `node scripts/lazy-load-check.mjs --root .`: 734 files scanned, unchanged, all five heavy deps still dynamic. Tables stay at 71 and the guide library at 203. Still unmeasured: install size, web bundle size, cold server load.

**Weight at `fa8c25afd` (2026-12-14, second measurement the same day).** `node scripts/code-stats.mjs . --json`: 2,742 files, 641,054 lines; TypeScript 1,622 files and 433,508 lines. Since the 09:13 measurement at `7e3eef448`: +2 files and +630 lines, from the orchestrator deny list, the free-tier budget and the browser option. `node scripts/lazy-load-check.mjs --root .`: 734 files scanned, unchanged, all five heavy deps still dynamic. Dependencies 50 and 52; tables 71; guides 203. Still unmeasured: install size, web bundle size, cold server load.

**Weight at `132d47b58` (2026-12-15, this pass).** `node scripts/code-stats.mjs . --json`: 2,748 files, 642,027 lines; TypeScript 1,627 files and 434,250 lines. Since `f0f9732db` on 2026-12-14: +6 files and +1,603 lines, the new files being `src/shared/turn-budget.ts` and `src/shared/request-priority.ts` plus their tests. `node scripts/lazy-load-check.mjs --root .`: 736 files scanned (was 734), all five heavy deps still dynamic. Dependencies 50 and 52; tables 71; guides 203. Still unmeasured: install size, web bundle size, cold server load.

**The map's own weight, and the index (2026-12-15).** `docs/code-map-index.md` states its own measurement: the whole map is 32,299 tokens by Groq's counter against an 8,000-token window on the free tier, so it cannot ride in one request, and the index stays under 1,500 tokens so that one row plus one section can. The index carries 47 rows, one per file, and is generated from this map. Source weight at `4d73c542d`: `node scripts/code-stats.mjs . --json` gives 2,761 files and 643,580 lines; TypeScript 1,639 files and 435,676 lines. `node scripts/lazy-load-check.mjs --root .`: 741 files scanned, all five heavy deps still dynamic. Still unmeasured here: install size, web bundle size, cold server load.

**Weight at `1a1d19655` (2026-12-16, this pass).** `node scripts/code-stats.mjs . --json`: 2,763 files, 643,886 lines; TypeScript 1,641 files and 435,880 lines. Since `4d73c542d` on 2026-12-15: +2 files and +306 lines, the new file being `src/shared/provider-request.ts` and its test. `node scripts/dep-audit.mjs --root .`: 50 dependencies, 52 dev dependencies, the same five heavy deps must stay lazy; `node_modules` absent so install size is skipped. `node scripts/lazy-load-check.mjs --root .`: 742 files scanned (was 741), all five heavy deps still dynamic. Tables 71. Still unmeasured: install size, web bundle size, cold server load.

**Weight at `531bafb9` (2026-12-16, second measurement the same day).** `node scripts/code-stats.mjs . --json`: 2,764 files, 644,028 lines; TypeScript 1,642 files and 435,986 lines. Since `1a1d19655`: +1 file and +142 lines, all of it in `src/runtime/index.ts`, `src/runtime/prompt.ts`, `src/shared/deferred-reply.ts` and their tests. `node scripts/lazy-load-check.mjs --root .`: 742 files scanned, unchanged, all five heavy deps still dynamic. Dependencies 50 and 52; tables 71. Still unmeasured: install size, web bundle size, cold server load.

**Weight at `09eb2440` (2026-12-17, this pass).** `node scripts/code-stats.mjs . --json`: 2,813 files, 651,445 lines; TypeScript 1,690 files and 442,366 lines. Since `531bafb9` on 2026-12-16: +49 files and +7,417 lines, the largest single day since 2026-12-08. It is the initiative subsystem (11 modules plus tests), the page reader (port, adapter, text), the desktop hand (provider and tools), and the autonomy map. `node scripts/lazy-load-check.mjs --root .`: 762 files scanned (was 742), all five heavy deps still dynamic. Dependencies 50 and 52; tables 75; guides 203. Still unmeasured: install size, web bundle size, cold server load.

**Weight at `9e7fe290` (2026-12-18).** 2,818 files, 651,935 lines; TypeScript 1,694 files and 442,772 lines. Since `09eb2440` on 2026-12-17: +5 files and +490 lines, the smallest delta in a week, and it is the free-tier request shape, the soak's criteria and the desktop's release path, not a new subsystem. Tables 75, guides 203, lazy-load 762 files with the same five heavy deps dynamic, deps 50 and 52. Unmeasured: install size (node_modules absent in this sandbox, so `dep-audit` skips the size check), web bundle, cold start.

**Weight at `2776492a` (2026-12-19).** 2,825 files, 654,011 lines; TypeScript 1,696 files and 444,121 lines. Since `9e7fe290`: +7 files and +2,076 lines. The new subsystem is `windows-client/`, 249 lines of Rust that speak MCP and do nothing else yet; the rest is the `turn_events.outcome` column, the sweep's action loop and the installer's signing file. Tables 76, guides 203, lazy-load 763 files, five heavy deps dynamic, deps 50 and 52. Unmeasured: install size, web bundle, cold start.

**Weight at `eb68ea97` (2026-12-20).** 2,900 files, 674,793 lines; TypeScript 1,717 files and 447,029 lines. Since `2776492a`: +75 files and +20,782 lines, the largest single day so far, and it is not product code: `skills/explainer-video/` is a vendored renderer with its own engine, and `src/providers/local-voice/jarvis/` is seven files of on-device voice. Tables 76, guides 203, lazy-load 775 files, five heavy deps dynamic, deps 50 and 52. Unmeasured: install size, web bundle, cold start.

**Weight at `05d1c96c` (2026-12-20, second measurement the same day).** 2,941 files, 676,431 lines; TypeScript 1,717 files and 447,087 lines. Since `eb68ea97` the same morning: +41 files and +1,638 lines, and 38 of those files are working scripts in the repository root rather than product code. Tables 76, guides 203.

**Weight at `5eb35cef` (2026-12-21).** 2,909 files, 676,771 lines; TypeScript 1,723 files and 447,662 lines. Since `05d1c96c`: 32 files fewer and 340 lines more — 38 root scripts deleted, six files added. The repository root holds no `.sh` or `.py` file for the first time. Tables 76, guides 203.

**Weight at `f2725f51` (2026-12-21, second measurement the same day).** 2,915 files, 677,472 lines; TypeScript 1,725 files and 447,951 lines. Since `5eb35cef` the same morning: +6 files and +701 lines — the engine log, the two measure scripts, their tests. Tables 76, guides 203.

**Weight at `805ad58c` (2026-12-21, third measurement the same day).** 2,915 files, 677,643 lines; TypeScript 1,725 files and 448,096 lines. The #1040 merge added 145 lines and no file: the measured ceiling, `carriesTurn`, the fit filter and `noRouteBody`. Tables 76, guides 203.

## 17. What others do differently

Only where it touches a subsystem above. Each entry says what that project does, and where Mute stands, so a change can be judged against a working alternative rather than an opinion.

- **Tool search (§6).** Anthropic's hosted tool search marks definitions `defer_loading: true`, keeps one tool non-deferred, and returns matches as `tool_reference` blocks the API expands. Its docs put a five-server setup at about 55k tokens of definitions, claim over 85% saved by loading 3–5 tools, and say selection accuracy degrades past 30–50 tools. Mute reaches the same shape with its own search extension over the declared loadout, and goes further by returning a namespace's guide the first time a tool from it loads. <https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool>
- **Free-tier routing (§7).** LiteLLM separates retry, fallback and cooldown by scope, and moves a request to another deployment when one is over its daily limit; an open issue asks for cooldown TTL to tell a 429 rate limit from exhausted quota. Mute already separates failure reasons with different cooldowns (auth 15 min, billing 6 h, retired 24 h), which is the distinction that issue asks for. <https://docs.litellm.ai/docs/router/learn/reliability> and <https://github.com/BerriAI/litellm/issues/27470>
- **Which failures deserve a retry, and which are the request's own fault (§7).** LiteLLM's reliability page lists the failures it will not retry: a 4xx other than 401, 403, 408, 409 and 429, and a not-found error, because another deployment would answer the same way. That is the same distinction Mute drew on 2026-12-21 when a 400 naming a model stopped being recorded as provider downtime and became `request-shape` with a two-minute guard (§26, §39). <https://docs.litellm.ai/docs/router/learn/reliability>
- **An empty tool list is not sent (§6, §7).** The Pi runtime Mute vendors fixed the same defect in April: `tools: []` is refused by some OpenAI-compatible endpoints (DashScope answers 400 `[] is too short - 'tools'`), so the field is omitted when nothing is loaded rather than sent empty. Mute reached the same conclusion from its own 400 on 2026-12-17 and put the rule in `src/shared/provider-request.ts`, which both roads pass through. <https://github.com/badlogic/pi-mono/pull/3650>
- **Queue and worker design (§3).** pg-boss and Graphile Worker both give a named queue a concurrency of 1 plus retry and dead-letter policy, and the common guidance is to enqueue in the same transaction as the write and keep handlers idempotent. Mute sends its drain job in the transaction and adds a per-turn fence token and lease on top, but idempotency lives in `pending_tool_calls` rather than in the job itself. <https://pgboss.io/api/queues> and <https://worker.graphile.org/docs/techniques>
- **Memory (§5).** Letta keeps always-visible core blocks in context with archival memory outside it; mem0 extracts in one pass and searches before the next request. Mute splits the same way (a rendered index in the prompt, selection by the curator) but stores everything in one 256 KB JSON object, so there is no per-note history and no partial read. <https://docs.letta.com/v1-sdk/memory/context-hierarchy/index.md> and <https://docs.mem0.ai/core-concepts/how-it-works>
- **Container browser (§8).** Steel Browser runs one Chrome behind a REST API in a single Apache-2.0 Docker image; Mute uses a Unix-socket bridge into a read-only container, namespaced per data root, with sessions as tabs in that one browser. A REST surface would make the browser reachable from more than the server, which is a security decision, not a convenience one. <https://steel.dev/docs/self-hosting/steel-browser>
- **Agent loop and event stream (§3).** OpenHands separates an agent abstraction, an event stream that records every step, and a Docker runtime for execution. Mute has the same three pieces in another shape: turns in `thread.ts`, `turn_events` plus `/api/turns/:id/trace`, and a container per task. The difference worth knowing is that OpenHands' event stream is the resumable state, while Mute's trace is written for audit and the resumable state is the `turns` row. <https://arxiv.org/html/2407.16741v3>
- **Code-driven browser control (§6, §8).** browser-use gives the model a persistent Python REPL against raw CDP; Mute's `browser_run` gives it a JavaScript snippet against a wrapped `page` object with a 20-action and 30-second ceiling. Theirs is open-ended code, ours is bounded by design, which is why the tool list stays small. <https://github.com/browser-use/browser-use>
- **Repository maps (§13).** aider sends the model a map of the repository's files and key symbols with their signatures, ranked by a graph algorithm over the file dependency graph and cut to a token budget. Mute's `code-map.ts` ranks files by importer count and exported symbols inside a token budget, and the project brief ranks a project's own memory the same way; neither includes signatures, so a reader of the map knows a file matters without knowing its API. <https://aider.chat/docs/repomap.html>
- **A critic before finishing (§13).** OpenHands scores each agent action with a critic model between 0 and 1 and retries below a threshold. Mute's version is deterministic instead of learned: `reviewWork` looks for a completion claim with no named evidence, `taskVerdict` bounds the retries, and `verifyClaims` stats the files, asks git for the commits and re-runs the claimed tests. A model can be wrong in both directions; a file that is not there cannot. <https://docs.openhands.dev/sdk/guides/critic>
- **Sandbox isolation (§8).** E2B's four requirements for running generated code are its own kernel, one session, no secrets, and allowlisted egress. Mute's `compose.yaml` already drops all capabilities, sets `no-new-privileges` and puts egress behind a separate `workspace-network` sidecar holding `NET_ADMIN`; `src/shared/env-allowlist.ts` keeps only allowlisted names and reports dropped secret-looking ones. <https://e2b.dev/resources/run-ai-generated-code-safely>

- **Deferred tool loading (§6).** Anthropic's Agent SDK tool search withholds tool definitions from the context and loads them on demand; `ENABLE_TOOL_SEARCH=auto:N` turns it on once deferrable definitions reach N% of the context window (default 10%), a search returns up to five tools, and matching runs against names and descriptions. Mute defers connected MCP tools and Composio actions behind `tool_search` and keeps four core guides always listed; it has no threshold that switches deferral on by size. https://code.claude.com/docs/en/agent-sdk/tool-search
- **Tool search as a provider feature (§6, §7).** OpenAI's Responses API takes `tool_search` as a tool, recommends namespaces or MCP servers over individual deferred functions, and shows the model only the namespace name and description at request start (`gpt-5.4` and later). Mute implements the same shape itself, in its own prompt and tool registry, so the behaviour does not depend on the provider. https://developers.openai.com/api/docs/guides/tools-tool-search
- **Context overflow (§4).** Langroid handles overflow before the call by shrinking the requested output first, then compressing history, then failing with a hint; its two history strategies are `truncate` (shorten early messages, keep the sequence) and `drop_turns` (drop whole turns oldest first). Mute's `request-budget.ts` drops oldest history rows and keeps the newest message whole, which is `drop_turns` without the turn boundary. https://langroid.github.io/langroid/notes/context-overflow/
- **Parallel agents and browser state (§3, §8).** A write-up published 2026-12-10 shows the failure directly: three agents sharing one browser context all end up signed in as whichever signed in last, because a context is one cookie jar; the working patterns are a Playwright context per agent under a concurrency limit, or one saved profile per agent. Mute's unwired orchestrator does the same thing on disk (`workerPaths` gives each worker its own `browser/` profile) but nothing runs it yet. https://dev.to/gobrowz/run-ai-agents-in-parallel-each-with-its-own-browser-fj9

- **Local MCP servers are not sandboxed by the protocol (§7).** The MCP project's own guidance says a local server is an ordinary OS process with all the access of the user who launched it: the stdio transport is not a sandbox, the security decisions happen before launch (what you install, how you isolate it), a tool catalog is itself instructions the model reads, and configuration-level allowlists are cooperative because nothing stops a compromised server from reading anything. Mute's craft bridge matches the shape (loopback HTTP, a seven-tool allowlist, `--allow-run` on the server) but the server still runs as the owner, so the allowlist is the only boundary. https://modelcontextprotocol.io/docs/draft/tutorials/security/local-server-security
- **Output guardrails as a stage, not a prompt line (§4).** Langfuse's gateway guardrails inspect requests and responses against pattern rules or decision models and then block, redact or log; LangChain's guardrails do the same at named points in an agent run. Mute's `reviewAnswerBody` is the same idea in code, but it runs on the free-tier answer path only, not on every reply. https://langfuse.com/docs/gateway/features/guardrails https://docs.langchain.com/oss/python/langchain/guardrails
- **Request and response logging as a requirement (§4).** OWASP's AISVS has a whole chapter section (C12.1) for request and response logging with four numbered requirements, which is the shape Mute's `request-journal.ts` now has: a redacted record per request, with `redactSecrets` before anything is written. https://github.com/OWASP/AISVS/blob/main/1.0/research/chapters/C12-Monitoring-and-Logging/C12-01-Request-Response-Logging.md

- **Budgets at turn boundaries, not mid-call (§3).** open-multi-agent's budgets page states the rule Mute's orchestrator now follows: budgets are checked at turn and task boundaries, so a run can overshoot its ceiling by up to one model turn, and a budget that trips is reported as an event rather than thrown. Mute checks before a turn is enqueued and reports the ceiling by stopping the waiting workers, which is the same trade made in a different place. https://github.com/open-multi-agent/open-multi-agent/blob/main/docs/budgets-and-limits.md
- **On-device translation (§13).** Mozilla's Project Bergamot ports a Marian-based translation engine to WebAssembly with per-pair models and runs it locally in Firefox, which is the same trade Mute makes in `src/providers/local-translate/`: a small quantized model in-process for the direction it knows, and a hosted model for the rest. Bergamot runs in wasm in the browser; Mute runs ONNX in Node, so the difference is the runtime, not the design. https://blog.mozilla.org/en/mozilla/local-translation-add-on-project-bergamot/ https://github.com/browsermt/bergamot-translator

- **Holding the first chunk before answering (§7).** TrueFoundry's first chunk gate reads the first chunk from a streaming provider before it starts the response to the client, because once a `200` and the first bytes are written the request can no longer be retried or routed elsewhere; a provider can answer `200 OK` and then report the failure inside the stream. Mute's `firstEventWithin` with `firstTokenLimitMs = 8_000` is the same gate with a clock instead of a content check, and one retry before the provider is left. https://www.truefoundry.com/docs/ai-gateway/first-chunk-gate
- **Soak testing as a release gate (§10).** Switchyard's soak test sends sustained closed-loop traffic through a release candidate for 48 hours before code freeze, covering streaming and non-streaming, growing conversations, large tool catalogs and tool-call bursts, and checks `/health` and `/metrics` every minute. Mute's soak runs 24 hours in four legs and judges each leg by the exchanges it planned; the gap is the health and metrics sampling between legs, which Mute does not do in the harness. https://nvidia-nemo.github.io/Switchyard/operations/soak_test/

- **Publishing the provider's caps (§7, §19).** `docs/src/content/docs/connect/models.mdx` now states what a free model actually allows: the anonymous tier answers one reply every 45 seconds per address and 100 a day per address, and OpenRouter's `:free` models allow 20 requests a minute and 50 a day while the account has bought fewer than 10 credits, 1,000 from there, with the note that one conversation turn used a median of two requests. That is the shape a free-tier product needs, because the cap is the provider's and the user cannot see it otherwise. **unverified:** the per-day numbers against the provider's own page today, because `openrouter.ai/docs/api_reference/limits` rendered no text to a fetch and only the plan table on `openrouter.ai/pricing` was readable; the numbers are Mute's statement until checked against the provider. https://openrouter.ai/docs/api_reference/limits https://openrouter.ai/pricing

- **Priority classes at a gateway (§7).** Shepherd's priority scheduler replaces a flat first-come queue with a priority-aware admission layer: the client declares a class in a header, the gateway admits higher classes first, reserves capacity for them and can preempt a lower-class request that has not started streaming. Mute's version is smaller and internal: two lanes (`answer` and `internal`) chosen in code rather than by a header, with no preemption, because the thing being protected is one provider slot on a free tier rather than a shared backend. https://smg-project.github.io/smg/concepts/reliability/priority-scheduling/
- **Cooldown granularity and backoff (§7).** ogem keeps model-scoped and account-level cooldowns with exponential backoff (base 15 s, max 5 min, multiplier 2, reset after 10 min). Mute keeps the same two scopes (`KeyState.cooldownUntil` and `RouterState.accounts`) but no backoff of its own: it waits the time the provider states, and for a keyless daily cap it waits to the next UTC midnight instead of probing the door every minute. https://github.com/yanolja/ogem/blob/v1.6.2/routing/cooldown.go

- **One transform layer for every provider (§7).** Portkey's gateway funnels every provider through one `transformToProviderRequest` service, which is the same argument Mute made in #806: a setting written at one call site is invisible at the other. The difference is where the layer lives — Portkey's sits in the gateway, so a client that talks to a provider directly never meets it; Mute's is a shared module both roads call, which is what makes the runtime's own send and the gateway agree. https://github.com/portkey-ai/gateway/blob/main/src/services/transformToProviderRequest.ts
- **Declarative request transformation (§7).** agentgateway computes and sets LLM request fields with CEL expressions at the gateway, so a field can be added per route without code. Mute's table is static and keyed by model id instead: no expression language, no per-route config, and the only dynamic part is the caller's own value, which is never overwritten. https://agentgateway.dev/docs/standalone/latest/documentation/llm/transformations/

## 18. What Mute already has, against ten named products

Read from the code, not from `package.json`. "Nearest" is what exists in another name, so nothing gets proposed twice.

| Item                                                                                       | Has it                                 | Files that prove it                                                                                                                                                       | What is missing, or the nearest thing                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. OpenHands-style agent loop with a per-task sandbox, a browser and a step log            | Partial                                | `src/server/thread.ts`, `src/providers/docker/task-containers.ts`, `src/shared/container-per-task.ts`, `src/server/turn-traces.ts`, `src/web/components/trace-drawer.tsx` | The loop, a container per task (own network mode, read-only root, mounts, seconds limit) and a step log all exist. The browser is one per data root, not per task, and the trace is an audit record, not a resumable event stream. A task's close is now reviewed and verified against the files and the repository (`src/server/task-review.ts`, `src/server/task-verify.ts`).                                                                                                        |
| 2. browser-use, or code-driven browser control                                             | Yes                                    | `src/runtime/tools.ts:654` (`browser_run`), `src/runtime/browser-run.ts`, `src/providers/agent-browser/devtools.ts`                                                       | Nothing structural. A snippet gets 20 actions, 30 s and 40k characters of output, and committing actions still pass the trust check.                                                                                                                                                                                                                                                                                                                                                   |
| 3. Playwright as the browser layer, and how many browsers at once                          | No                                     | `src/providers/agent-browser/daemon-contract.ts`, `src/providers/container-browser/index.ts:29`, `src/server/lanes.ts:34`                                                 | No Playwright dependency or import anywhere. The layer is the `agent-browser` binary over its own DevTools client. One Chromium per data root in the `mute-browser` container, sessions are tabs in it, and browser actions are capped at 2 at a time by the browser lane (`MUTE_LANE_BROWSER_SLOTS`, default 2, `src/server/lanes.ts:34`). Inside it the driver evicts idle sessions after 5 minutes, and on a host with under 2 GB it caps live sessions at 2 and evicts after 15 s. |
| 4. LiteLLM-style retry, fallback and cooldown                                              | Yes                                    | `src/server/free-tier/router.ts`, `src/server/free-tier/gateway.ts`, `src/providers/pi/fallback.ts`, `src/providers/pi/index.ts`                                          | No price or latency balancing and no per-key daily counters; cooldowns are learned from observed 429s and split by failure reason.                                                                                                                                                                                                                                                                                                                                                     |
| 5. pg-boss or an equivalent durable queue in Postgres, as opposed to in-process lane slots | Yes                                    | `src/server/thread.ts:175` (`boss`), queue `thread-drain` (107), `src/server/schedules.ts` (pg-boss scheduler), `src/server/procedure-curator.ts`                         | Both exist and both are in Postgres: pg-boss runs the work, `lane_slots` rows cap concurrency. Nothing queue-like is held in process memory.                                                                                                                                                                                                                                                                                                                                           |
| 6. Steel Browser or E2B, or our own equivalent for a browser and a sandbox per agent       | Partial                                | `src/providers/container-browser/`, `Dockerfile.browser`, `src/providers/docker/task-containers.ts`, `compose.yaml`                                                       | Our own browser container and a per-task workspace container exist, hardened (all capabilities dropped, no-new-privileges, egress behind a sidecar). Isolation is container level, not a microVM, and the browser is not per task.                                                                                                                                                                                                                                                     |
| 7. Medusa or any storefront code                                                           | No                                     | None. Nearest: `src/runtime/tools.ts:686` (`pay`), `src/server/payments.ts`, `src/shared/browser-errors.ts`, `src/runtime/skills/shopping/SKILL.md`                       | No catalog, cart, order or payment-processing code. Shopping runs in the owner's browser with `pay` and a vault card, guided by the `shopping` and `ecommerce-operations` skills.                                                                                                                                                                                                                                                                                                      |
| 8. Cal.com or any booking code                                                             | No                                     | None. Nearest: `src/server/schedules.ts` (owner's own runs), `src/shared/presentation.ts:425` (booking cards), `src/runtime/skills/restaurant-booking`                    | No availability engine, slot search or hold; a reminder can only be a schedule. Booking sites are driven in the browser and shown as cards.                                                                                                                                                                                                                                                                                                                                            |
| 9. Ghost or any publishing and newsletter code                                             | No                                     | None. Nearest: `src/runtime/skills/writing-and-content`, `src/server/feedback.ts` (email delivery), `docs/` (Astro site)                                                  | No content model, subscriber list or send pipeline.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 10. CloakBrowser, stealth or fingerprint-patched browser, or any anti-bot handling         | No stealth; detection and handoff only | `src/runtime/landed-check.ts` (challenge/login URL detection), `src/server/browser-neko.ts`, `/api/browser-handoff/*` in `src/server/app.ts`                              | No fingerprint spoofing, proxy rotation or captcha solving. A challenge or sign-in page is detected and the real page is handed to the owner to finish.                                                                                                                                                                                                                                                                                                                                |

**Craft bridge binding, checked 2026-12-11 (§17 question).** `craftBridgeCommand` (`src/server/craft-bridge.ts:71-91`) runs `npx -y supergateway --stdio "craft-anything-cli mcp --allow-run --all-tools" --outputTransport streamableHttp --stateful --port 8420 --host 127.0.0.1`, so the listening address is passed as loopback explicitly and the supervisor probes only `http://127.0.0.1:8420/mcp` (`craftBridgeEndpoint`, `:10`). The server itself runs with `--allow-run --all-tools`, so the only gate on what the model can call is Mute's own allowlist (`craftToolAllowed`, `:32`). That gate is cooperative, not a barrier: «الحد على الأدوات تعاوني؛ لو العملية نفسها اتقادت، الـallowlist مش هيمنع» (the tool limit is cooperative; if the process itself is driven, the allowlist will not stop it). The loopback guarantee has the same shape: `--host 127.0.0.1` is passed explicitly, but `npx -y` resolves `supergateway` at launch with no pinned version, so the guarantee holds only while the version it fetches honours the flag. Pinning the version is what makes the guarantee real. **unverified:** which version `npx -y` resolves today, and whether that version binds as asked.

**Update 2026-12-10.** Row 1's nearest equivalent is now `src/server/orchestrator/`: a worker dispatcher with one task per worker, a slot borrowed from the lane leases, one retry with a different approach, a 10-minute stop, and per-worker `workspace/`, `browser/` and `files/` trees. It is present and tested (`tests/orchestrator.test.ts`) but behind `MUTE_ORCHESTRATOR` (unset by default) and imported by nothing, so row 1 stays Partial.

**Before writing "no import", "dead code" or "not wired" (rule set 2026-12-11 after two wrong claims).** Search the whole repository, not `src` alone: `rg -n '<name>' --hidden -g '!.git' .` covers tests, scripts and config, and a second pass for the exported symbol names catches an import written as a bare specifier. Two claims in this map were wrong for exactly this reason: "no route reaches the live translator" (2026-12-10) and "the three live session files are dead code" (2026-12-11). If the search is not conclusive, write **unverified**, not "none".

**How to re-check this map.** `git log --oneline --stat af4ef33..main` for what moved; `rg -o "CREATE TABLE IF NOT EXISTS [a-z_]+" src` for the table set; `rg -n "^export function register" src/server` plus the `registerRoutes` pattern for route owners; `rg -n "defineTool" src/runtime/tools.ts` for the tool set.

## 19. Recorded 2026-12-09: the free-tier bottleneck and what follows

Read at `e43d44134` (2026-12-09 18:09), later than this map's anchor; every other section is still at `728f9baff`. Each item carries its own status, so a later pass can see which one moved.

- **The 45-second gate.** `src/server/request-queue.ts` holds `serialHosts = ['text.pollinations.ai']` and `minimumProviderIntervalMs = 45_000` (line 23), with `retryBackoffMs = [45_000, 60_000]`, `paceDelay` and `turnWouldOverrun`. The file's own comment records the measurement: a 200, a 3,000 and a 12,000 character request all answered `402 FREE_LIMIT "Free limit reached: 1 reply every 45 seconds per IP"`, so the ceiling is the clock and not the request size. Verified in code.
- **The arithmetic.** Two model calls in one turn on that host cannot finish under 90 s, because each waits out the interval. Reported on 2026-12-09: 130–179 s per turn and 84–122 s to first token. Those are the owner's runs, not a repository measurement, and the map records them as reported rather than measured.
- **Streaming is broken, and the code shows it.** `flushText` (`src/runtime/index.ts:668`) sends the buffered text only when `(speakNext || owed.length)` holds together with a revision or owed change, so an ordinary chat turn never sends it; `completeStream` (`:690`) then sends `context.delta('', streamId, true)`, an empty final delta. The channel exists and the text is never filled. Verified in code.
- **Recall costs two model calls.** `src/server/memory-recall.ts` asks for a plan (`planDeadline` 1,000 ms, line 98) and a rank (`rankDeadline` 1,000 ms, line 182), both gated on `options.curator.configured && canContinue()`. On a serial host that is two waits of 45 s inside one reply. **Decision, 2026-12-09, not implemented:** recall becomes deterministic through `memory.find`, and the model calls stay only for remember, review, access and skill.
- **Multi-provider routing.** Today providers are a list in `src/server/free-tier/providers.ts` (`pollinations` at 102, `baseUrl` `text.pollinations.ai/openai`), and `src/server/free-tier/router.ts` already carries per-key cooldowns (auth 15 min, retired 24 h, failure 30 s, timeout 60 s, quota 60 s, billing 6 h) with `FailureReason = quota | auth | billing | server | network | retired`. **Decision, 2026-12-09, not implemented:** adding a provider is configuration rather than code, failover on 429 or 402 is immediate, and independent calls inside one turn run on different providers in parallel.
- **Free providers only.** No paid provider is in scope; the search for more free ones runs against public GitHub lists. Recorded as a constraint, not as a code fact.

**Status on 2026-12-11 (re-read at `762f60b43`).** Items 1, 2 and 4 above have moved; 3, 5, 6 and 7 have not. The gateway now also reviews the answer (`reply-review.ts`), journals the request (`request-journal.ts`) and classifies its difficulty (`request-difficulty.ts`), none of which changes the items below.

- Item 1 (the 45-second gate) is now conditional: `paceInterval(hasAlternative)` in `src/server/request-queue.ts` returns 1,500 ms when another provider can take the call and 45,000 ms only when the host is the only one (`src/server/request-log.ts:519-525`). The 45,000 ms constant still exists, so a single-provider deployment still waits it out.
- Item 2 (streaming) is fixed in the gateway: `relayStream` (`src/server/free-tier/gateway.ts:159`) relays SSE line by line, holds the tail so a delta is never split, and rewrites the provider model name to the alias. Whether the UI renders it incrementally was not re-read in this pass.
- Item 4 (recall costing two model calls) is fixed: `src/server/memory-recall.ts:98` answers without a model call on an ordinary turn, and `:115` keeps one ranking call for the case where nothing matched.
- Items 3, 5, 6 and 7 were not re-checked in this pass; treat their line numbers as of `e43d44134`.

**The caps are published to the user now (2026-12-14).** `docs/src/content/docs/connect/models.mdx` names the numbers this section recorded: one reply every 45 seconds per address and 100 a day on the anonymous tier, and 20 requests a minute with 50 a day (1,000 after 10 credits) on OpenRouter's `:free` models, plus the fact that a turn made a median of two requests. The page is the user-facing half of items 1 and 2 below; the constants in `src/server/request-queue.ts` are the code half.

## 20. Known flakes

Tests that fail on some runs and not others, with what the failure actually was. A flake recorded here is not permission to merge over it: it is the reason to look again, and twice in a row means it is not a flake.

- **`tests/local-voice.test.ts`** (the `check-voice` job). Seen 2026-12-16 on run `49916604477`, branch `feat/approval-store`, 3,771 ms: `✖ tests/local-voice.test.ts` with `Assertion failed: (env_->execution_async_id()) == (0)`. That assertion comes from node's own async-hooks bookkeeping, not from this repository's code, and the same job was green twenty minutes earlier on the same branch in run `49913471042`. The change under test touched `approvals.ts`, `db.ts` and one test; no voice code was involved. If it appears again, it is not a flake any more and the test needs to be understood before anything merges on top of it.
- **`tests/e2e.test.ts` "a step nobody asked for still waits for the approval card"** (shard 1). Seen 2026-12-16 on run `49918979660`, branch `feat/approval-store`: the test asserted the approvals table equalled exactly `[{NOD_schedule_pause, completed}]` and got a second row, `{codemode, pending}`, because the fixture model chose to try `codemode` as well. The model was not at fault and `codemode` is a real tool. The assertion was the defect: it pinned a list whose contents a model decides. It now asserts the invariant that matters, that the asked-for step completed and every other row is pending, without asserting a length or a tool set.

## 21. Recorded 2026-12-17: what #817 actually landed

`#817` was opened as the approval store and merged at `9157dbd4bc000e3cf860a0171329e1345b6e8225` with a description that said "not in this PR: wiring the gate to raise and consume". That description was wrong. The branch picked up the wiring commit while it was being prepared, and the review before merging read the CI run instead of the diff, so the second block landed unannounced.

What is on `main` from that merge, verified by reading the files at the merge commit:

- `src/shared/autonomy.ts` — `approvalCardText`, `ApprovalPort` and `approvalFor`. An initiative turn asks the store first: a granted approval for this action and target is spent on the call, and with no grant a card is raised.
- `src/server/approvals.ts` — `raiseToolApproval` and `grantToolApproval`, the latter spending the row with `status='used', consumed_at=now()` and `FOR UPDATE SKIP LOCKED` in one statement.
- `src/server/db.ts` — `target`, `initiative_id`, `expires_at`, `consumed_at` on `approvals`, additive.
- `src/runtime/index.ts` and `src/server/composition.ts` — the port on the runtime context and its adapter, which raises into the owner's active thread and raises nothing when there is no active thread.

The code is green: `tests/approval-wiring.test.ts`, `tests/approval-card.test.ts`, `tests/autonomy.test.ts` and `tests/autonomy-enforcement.test.ts` give 25 pass, 0 fail at that commit. Nothing is being reverted to make the description true; this section is the record.

The rule that follows: before asking for a merge, send the diff stat and the file list. A description is a claim about a diff, and reading a green run does not check it.

## 22. The initiative layer, in progress

The design is outside this repository. What exists in the tree is one piece of stage B.

- `src/server/initiative-candidates.ts` — `createInitiativeCandidates({ pool, ownerId })` with `initialize`, `record({ watcher, key, evidence })` and `list()`. The table `initiative_candidates` is unique on `(owner_id, watcher, key)`, so a finding seen again moves `last_seen` instead of adding a row. Nothing in the running product calls it yet: the watchers and the sweep are not built.
- `tests/initiative-candidates.test.ts` — three sightings leave one row with `last_seen` moved, two keys leave two rows, and a second pass changes no count. It needs `TEST_DATABASE_URL` and skips without it.
- `src/server/initiative-watchers.ts` — stage B watchers, one finding per thing noticed, no model call, no message, no write except a candidate. Built so far: `findUnfinishedTurns` (B2, A1) reads `turns` for a turn that failed with the promise or unfinished phrase `thread.ts` writes, and drops any thread that has a later turn, so one open matter per thread; the finding carries the turn id and the thread id as evidence. `unfinishedTurnSql` is exported so the anti-join cannot be deleted without a test failing. `findUnansweredOwnerMessages` (B5, A7) reads `messages` for a thread whose newest visible message is the owner's and has been for longer than the sweep's interval, and `closeAnsweredOwnerMessages` closes that watcher's own open candidates when the thread is answered again: the closing statement is the same condition negated, so the two cannot disagree about what answered means. Hidden messages are left out of both sides. `findStalledLoop` (B4, A4) reads the newest `loop_events` tick and applies `stalledFor` from `loop-guard.ts` rather than a copy of the rule; a loop that never ticked is not stalled, so a fresh install does not wake up to a complaint about itself. `findUntouchedProjectItems` (B4, A5) reads `project_memory` tasks and ideas still open or in progress, with `blocked_by IS NULL` - an approval, money or a secret is a wait on the owner and nagging about his own queue is not a finding - untouched for longer than the caller's window, and with no `wake_at` in the future, since an item that named a time to look has said when. `findFailedScheduleRuns` (B3, A3) reads `schedule_runs` joined to the turn the run caused, `turns.id = schedule_runs.turn_id`, and reports a run whose own turn failed; `since` is the sweep's watermark so a failure already looked at is not reported again. The link needs no schema change: `startRun` (`schedules.ts`) enqueues the run's turn and stores its id in `schedule_runs.turn_id`, and the same turn carries `source_id` `schedule:<scheduleId>:<jobId>`, which the finding keeps as a second identifier. The `u.session_id = r.turn_id` comparisons elsewhere in the loop catch later turns in the run's session, not the run's own turn. `findDueTasks` (B3, A2) reads `tasks` that are open with a `next_check` in the past: the work named a time to look again and nobody did. A task with no check time is waiting on a person, not on the clock, so it is not due. The failed schedule run of A3 is not built yet: a run's failure is recorded on the turn the run belongs to, and which turn that is needs reading before the watcher can be written honestly.
- `tests/initiative-watchers.test.ts` — the mapping from a row to a finding, an empty read producing nothing, and the query pinned by its own test: both failure prefixes, the `NOT EXISTS` anti-join on `(created_at, id)`, the owner scope and the limit. The suite has no database, so the rows are supplied and the SQL's behaviour against real rows is not exercised here; that is stated rather than implied.
- `src/server/initiative-policy.ts` — section 7, what initiative can see and what it is quiet about. `composeWatcherPolicy` lists every watcher as live, or dormant with a one-line `why` and the `needs` that would wake it; the six table watchers are live because the tables always exist, and `deadline` (A6) is dormant with "no calendar connected" until one is. `visibleDeadlinesSql` reads the only place a deadline can live in this tree - open tasks with `next_check` - and `deadlineLine` renders them with their source, so "which of my deadlines can it actually see" has an answer rather than an implication. No calendar table is invented and no deadline is inferred from prose.
- `tests/initiative-policy.test.ts` — dormant without a calendar and live with one, a blank calendar name not counting, every watcher listed with a reason when dormant, the deadline line in time order with its source, and the query reading tasks and nothing calendar-shaped.
- `src/server/initiative-closures.ts` — C4, an owner's dismissal, stored in `proactive_closures` - the table that already holds dismissals - rather than a second table with its own dismissal path and its own meaning of "changed". `candidateIdentity` names the matter `initiative:<watcher>:<key>`, `evidenceVersion` fingerprints the evidence so "changed" is a comparison, and `closureAllowsReport` is proactivity's own reopen rule: a dismissal with the same evidence keeps the candidate quiet, and evidence that moved brings it back. Nothing calls it yet: the digest runner and the dismissal surface are what will.
- `tests/initiative-closures.test.ts` — the identity, a stable version across key order and a different one across content, no dismissal meaning reportable, the same evidence staying quiet and changed evidence reopening, and the statements writing to `proactive_closures` rather than a table of their own.
- `src/server/thread.ts` (D2) — `initiativeQueue` (`initiative-drain`) sits beside `thread-drain`, and `claimTurns(threadId, lane)` carries the lane in the SQL: `(u.source = 'initiative') = $3`, so the owner's drain claims everything that is not initiative work and the initiative drain claims only that. `drainThread` takes the lane, the second worker runs on `initiative-drain` with its own `localConcurrency: 1` and is created only when `MUTE_INITIATIVE` is on, and `enqueueTurn` sends an initiative turn to that queue and refuses to enqueue one at all while the flag is off. `TurnSource` gained `initiative`, which is also in the analytics `source` enum.
- `tests/initiative-queue-live.test.ts` — D2's proof, in the `check-live` job where a real Postgres is available: two real pg-boss queues with two real workers at the product's concurrency, an initiative job sent first and an owner job second, the order the handlers ran recorded and asserted; and `claimTurns` against real rows proving neither lane can claim the other's turn. It is a live test rather than a shard test because it needs a database and a queue, and a test that skips every run would prove nothing.
- `src/server/initiative-observe.ts` — the loop the owner watches: `observePass` runs one sweep, records candidates, composes the digest decision and returns a report; `writeObserveReport` puts it at `<dataRoot>/initiative/observe.json`; `createObserveLoop` ticks every five minutes and never overlaps itself. **Observe-only is a constant in code, not a flag**: `observeOnly` is `true` with no environment variable behind it, and `refuseOutsideObserve(action)` throws for anything that would send, click, pay, sign in or share - so a flipped `MUTE_INITIATIVE` starts a loop that watches and records, not one that can act. The report carries the counts, the open candidates, the digest it would have sent with the reason when it would not, which watchers are live and which are dormant, and what it refused (empty is the expected answer).
- `tests/initiative-observe.test.ts` — the lock cannot be turned off by `MUTE_INITIATIVE`, `MUTE_INITIATIVE_OBSERVE`, `MUTE_OBSERVE_ONLY` or `MUTE_INITIATIVE_ACT`; every outside action is refused with `ObserveOnlyRefusal`; a pass reports counts, digest text and dormant watchers without sending; and the report lands at a stable path with `digest: null` and the reason when there is nothing to say.
- `src/server/initiative-slice.ts` — D1, the reserved slice and the flag in front of the whole layer. `MUTE_INITIATIVE` is off unless it is exactly `1`; ten calls a day by default (`dailyCallSlice`) out of the free tier's hundred; `admit()` is one statement, an insert that happens only while the day's count is under the slice, so two callers cannot both see a free slot. The answer's own slot is protected elsewhere and already: every model request carries a lane (`src/shared/request-priority.ts`), the answer in `answer` and everything internal behind it, so an initiative call can queue but cannot jump. This file limits how many there are at all. Nothing calls it yet; the timer the owner decides on is what would.
- `tests/initiative-slice.test.ts` — the flag is off for `''`, `'true'` and `'yes'` and on only for `'1'`; the flag-off path does not touch the database; a free slot is taken and a spent slice is refused with its reason; and the admission is pinned as one statement with its count and limit in the SQL.
- `src/server/initiative-digest.ts` — C3, whether the initiative layer speaks and in what words: `composeDigest` is a pure function over what was found, when it last spoke and how many digests went unanswered. Four caps: one digest a day, three lines per item with the rest cut rather than padded, nothing at all when there is nothing material, and after two unanswered digests the third is held while the work behind it continues. Silence is the default and `reason` says which cap applied, so a quiet day can be explained instead of guessed at. `waiting` adds one line when candidates are queued behind a spent slice, so the queue is visible in the digest rather than dropped. Nothing sends anything yet: this decides, and C3's wiring plus the owner's decision about a timer is what would.
- `tests/initiative-digest.test.ts` — nothing material sends nothing, an item with no lines is not material, one material item sends one digest, the same item later the same day sends nothing, the fourth line is cut, and two unanswered digests hold the third.
- `src/server/initiative-verify.ts` — C2, the check runner. `verifyFinding` re-runs a watcher's own finder, the same query that made the finding: gone is `confirmed`, still there is `contradicted`, and a finder that throws is `unknown`. `verifyAction` applies the verdict: it records it on the action row, and on `contradicted` reopens the candidate through `createInitiativeCandidates().reopen` and writes one `failed` loop event, which is what `failureStreak` counts, so a system that keeps being wrong stops instead of trying forever. `countsAsSuccess` is the one place that answers whether a verdict may be read as the action having worked, and it answers yes only for `confirmed`. Nothing calls it yet: the digest (C3) is what will. (Corrected 2026-12-19: "Nothing calls it yet" was true when this was written and is not any more. `initiative-sweep.ts:4` imports `verifyAction` and calls it at `:228` on a later sweep than the one that opened the action; §28 records the loop. The sentence is kept so the correction has something to point at.)
- `tests/initiative-verify.test.ts` — confirmed, contradicted, and unknown, including that a check that throws writes no reopen and no failure; the contradicted case asserts the reopen, the single `failed` event and the recorded verdict.
- `src/server/initiative-actions.ts` — C1, the record every initiative action must write before it runs: `initiative_actions` with `expected jsonb NOT NULL`, and `start()` inserting the expectation in the same statement that starts the action. The guarantee is in the database, not the caller: a trigger refuses any later change to `expected`, so no code path, migration or hand-written update can give an action its expectation in hindsight. A verdict is a separate update that may set `verdict`, `checked_at` and `evidence` and nothing else. It is called now: `createDefaultSweep` in `src/server/composition.ts` builds it and passes it to the sweep as `actions`, so every finding opens an action through `start()`.
- `tests/initiative-actions.test.ts` — the start statement carries the expectation and has no `ON CONFLICT` or `UPDATE` path, the column is `NOT NULL`, the trigger refuses a changed expectation, and the verdict statement cannot touch `expected`. The suite has no database, so these read the statements the module actually runs; the behaviour against real rows was run by hand and is reported in the PR.
- `src/server/initiative-sweep.ts` — B6, the one sweep over every watcher: `createInitiativeSweep` runs them, records what they find through `createInitiativeCandidates().record`, closes what B5 must close, and writes exactly one heartbeat row to `initiative_sweeps` (owner, time, the four counts) - not to `loop_events`, which is the agent loop's own record and the evidence `findStalledLoop` reads: a sweep writing a tick there would reset the window it was measuring, so on a five-minute timer the stalled-loop watcher could never fire. Two heartbeats, two records, and a test runs the sweep twice over one quiet loop and finds it both times. When an `actions` dependency is supplied, a finding also opens an action, and a later sweep checks the actions that have had one tick to take effect, with the same watcher query that raised them (`verifyAction`), never with a model. A contradicted action reopens its matter through `candidates.reopen` and writes the failure event the loop guard's `failureStreak` counts; the count lands in the heartbeat as `verified`, and the observe-only path without `actions` is unchanged. No model call, no message, no decision; safe to run every five minutes with no budget. The watermark for the failed-run watcher is the previous row in `initiative_sweeps` (`createSweepStore().last()`), so a failure already looked at is not reported again. A watcher that throws is named in the tick detail and the others still run: one broken query must not blind the rest. `projectStaleMs` (three days) and `unansweredMs` (fifteen minutes) are the two windows, named here rather than buried in SQL.
- `tests/initiative-sweep.test.ts` — a quiet sweep writes no candidate and one heartbeat; a finding opens an action that is not checked in the same sweep, is confirmed a tick later when the condition is gone, and is contradicted when it is still there; three findings write three; a throwing watcher is named and the rest still run; the close path runs once and its count is reported; the default sweep wires exactly the six watchers the design names; and a loop quiet for twenty minutes is still found on the second sweep in a row, which is the test that caught the heartbeat resetting the window it measured.
- `POST /api/initiative/sweep` (`src/server/app.ts`) — the sweep by hand, and the only way to run it today: an authenticated route under the same owner key as every other `/api` path, which builds the candidates table if it is missing, runs `createDefaultSweep`, and answers with the counts it found, recorded and closed. It sends nothing, calls no model and starts no schedule. Nothing runs it on a timer yet, on purpose: a manual call is read before a cadence exists.

## 23. DeskDive, stage one: the hand

DeskDive (`github.com/lymvista/DeskDive`, MIT, Rust) is the desktop hand: it sees a screen and clicks and types on it, speaking MCP over stdio. Built from source, never from the published Linux binary, which links glibc 2.43 against our 2.35. `rustup` minimal plus `cargo build --release --locked` produces `target/release/deskdive`; the build ran across seven foreground calls, about ten minutes, because cargo resumes the same target directory.

- `src/providers/deskdive/session.ts` — `DeskDiveSession`. Starts the binary as `deskdive mcp`, sends `initialize` (protocol 2025-06-18) and `tools/list`, and exposes what it answers: `desktop_observe`, `desktop_act`, `overlay_annotate`, `session_status`, `session_resume`, `session_stop`. A tool call goes out as `tools/call` with a name and arguments. A call that does not answer inside its timeout ends the child and fails the call, so a hung click cannot stall a turn. `stop()` is idempotent and escalates to SIGKILL after two seconds. One child per turn, never a daemon.
- DeskDive's own destructive-action confirmation needs a physical click an MCP caller cannot grant. Mute's approval gate stands in front of a destructive call; the overlay is not a second gate and is not relied on.
- `scripts/check-desktop-hand.mjs` — the real check, against the built binary and a real X11 window. It is a script rather than a test because it needs a display and a built binary, and a test that skips every run would spend the suite's skip ceiling to prove nothing. Run it as `DESKDIVE_BINARY=/path/to/deskdive xvfb-run -a node_modules/.bin/tsx scripts/check-desktop-hand.mjs`. It asserts the six tools by name, that `desktop_observe` answers with a content array, and that a computed point click through `desktop_act` makes `xev` print `ButtonPress`. `xmessage` is not used: its button ignores synthetic clicks, and `xdotool` could not close it either, so it proves nothing about DeskDive.
- `tests/deskdive-session.test.ts` — the supervisor's timeout, crash and shutdown paths against a fake MCP child. The fake is strict: it answers `tools/call` and refuses any other method, because the first version of the supervisor sent the tool name as the method and a permissive fake agreed with the bug. The real binary answered `Method not found` and that is what caught it.

- `src/runtime/desktop-tools.ts` — the six tools as the registry declares them, behind one flag: `MUTE_DESKTOP_HAND=1`. With it unset the builder returns an empty list, so the model's tool list, the guidance catalog and the process table are exactly what they were; turning it on is the owner's decision, not a default. The input schemas are the binary's own, dumped from `tools/list`. `DESKDIVE_BINARY` names the binary and defaults to `deskdive` on `PATH`. One child per call, started and stopped inside the call, so nothing outlives the turn: measured 2026-12-17 on the built binary under Xvfb over three rounds, 0.47 s for the first call in a process and 0.15 s after.
- `tests/desktop-hand-flag.test.ts` — both halves of the flag. Off: none of the six in `muteTools`, no guidance entry, an empty builder, no session started. On: exactly the six appear and no other tool changes, and each one meets `decideToolCall` with its classification: `desktop_observe` and `session_status` allowed on a turn with nobody in it, the other four refused there and allowed when the owner is in the turn.
- The gate is not re-implemented for the hand: `runTool` in `src/runtime/index.ts` sends every declared tool through `decideToolCall` by name, and the six names are classified in `src/shared/autonomy.ts`.

**Known limits, recorded not fixed.** Wayland is capture-only, so input works on X11 only. Targeting is by point or text query, not by app handle. macOS and Windows are untested by us.

---

---

## 24. Recorded 2026-12-17, second pass: the 89 commits since `531bafb9`

The delta is 89 commits, 50 files added, 39 changed, one deleted. Most of it is §22 and §23, which were written as the modules landed. What changed under an existing section, read at `09eb2440`:

- **The free tier now answers under the lite system prompt, always.** `usesLitePrompt` (`src/providers/pi/index.ts`) returns true when the attempt is marked lite **or** the endpoint is the free tier's own base URL, and in both cases only when the system prompt is the standard one. The measurement is in the comment: the standard prompt is 4,912 characters and the lite one 1,175, so a free-tier attempt was spending 3,737 characters of a 16,000-character request on prompt before the owner's history. This replaces the old rule, where the lite prompt was the fallback after a provider refused for size or quota; a keyed provider keeps the full prompt, and a task or proactive prompt is never replaced. `tests/prompt-profile-choice.test.ts`.
- **A provider that names a wait is taken at its word for a server or network failure, not only for 429 and 402.** `src/server/free-tier/router.ts`: when `outcome.retryAfterMs` is set the entry's cooldown is that number, with `lastReason` `network` for status 0 and `server` otherwise. Measured 2026-12-14: pollinations answered 503 with a wait, the router cooled for the default, and the next attempt asked again inside the window the provider had just named. Auth, billing and a retired model keep their own windows.
- **Every request carries `ownerRef`.** `src/ports/agent.ts` puts a stable per-owner id on the request and `src/runtime/prompt.ts` includes it in the body. It is not a nonce: it is stable per owner and absent between turns of one conversation, so the free tier's request cache cannot answer one owner with another owner's cached reply when two owners share an opening line and a system prompt. `tests/prompt-owner-ref.test.ts`.
- **The merge tool.** §13 above.
- **`scripts/skill-catalog.ts` is checked against a published recipe.** `src/shared/skill-hash.ts` implements the open skills ecosystem's content-hash format (`skills-lock.json` version 2: every file but `metadata.json`, `.git`, `__pycache__`, `__pypackages__`; CRLF to LF in text files; sort by raw UTF-8 path bytes; path, NUL, byte length, NUL, content into one SHA-256; lowercase hex), so `--verify` recomputes hashes their tooling can check. The vectors live in `tests/skill-hash.test.ts`.

**Not re-read this pass, so not claimed:** the `.github/workflows` changes (`check.yml`, `measure.yml`, `memory-curator-nightly.yml`, `soak-leg.yml`), the two Dockerfiles and `compose.yaml`, `scripts/merge-pr.ts` beyond its usage lines and its two refusals, `src/providers/pi/skills.ts`, and the four modified runtime files (`src/runtime/index.ts`, `desktop-tools.ts`, `page-text.ts`, `prompt.ts`) past the hunks named above. §15 carries them as unverified rather than as behaviour.

---

## 25. Recorded 2026-12-17, third pass: the dev lead's three findings, checked against the code

Three findings came in from the dev lead. Each is recorded here as what the code says at `09eb2440`, with the part I could not verify named.

**1. The free-tier defaults still name the provider, but the live call does not take the default.** (Read with §26, 2026-12-18: the 400 and the cooldown described below were our own request shape, not provider health, and the router's constants and line numbers in this item have since changed. The paragraph is kept as written.) `freeTierUrl` is `https://text.pollinations.ai/openai` (`src/server/models.ts:332`) and it is the default argument of both builders: `freeTierDefinition(baseUrl: string = freeTierUrl)` (`:349`) and `freeTierRow = (baseUrl: string = freeTierUrl)` (`:444`). The one call site in the product passes the gateway instead: `freeTierRow(freeTierEndpoint(options.origin))` (`:572`), and `freeTierEndpoint` returns `new URL('/v1/free-tier', origin)` (`:342-347`). So today no production caller omits the argument, and I could not reproduce a live gateway bypass in `src` by reading: `rg` finds no other caller of either builder. What is real is the shape the finding describes: the default is a gateway-bypassing address, a future caller that omits it gets a connection that skips the chain, the fit check, the keyed retry and the training-policy gate, and nothing at the call would look wrong. **Unverified:** the observed 296-second cooldown on the client alias `openai/gpt-6-luna:classic`, and the 400 that preceded it. No constant in `src/server/free-tier/router.ts` produces 296 seconds (`FAILURE_COOLDOWN_MS` 30 s, `TIMEOUT_COOLDOWN_MS` 60 s, `QUOTA_COOLDOWN_MS` 60 s, `REQUEST_SHAPE_COOLDOWN_MS` two minutes); the only path to an arbitrary window is a provider that names one, which the router honours. **Resolved 2026-12-17:** the 296 seconds was never pollinations' window. It was `ollama`, the local road, which the gateway re-probes every 60 s and marks unavailable for five minutes, so `soonestAvailable` reported 240-300 s while the real blocker was the keyless road's own window; 676 cooling values in soak leg `50070073378` run 264-296 s and never below 240. The 400 itself matched `isInvalidModelFailure` and took the six-hour window, which is what this pass replaced with a two-minute `REQUEST_SHAPE_COOLDOWN_MS` and the `request-shape` reason.

**2. `tests/free-tier-wiring.test.ts:132-137` guards the defect, not the fix.** The test is named "a definition built without an origin still points at the provider" and asserts `freeTierDefinition().spec.baseUrl === freeTierUrl` at `:133`. The same file asserts the opposite for the live path at `:125-129`: `assert.notEqual(primary.definition.spec.baseUrl, freeTierUrl, 'calling the provider directly skipped the gateway: chain, fit, keyed retry and policy gate')`. Both are true at once because the default parameter is still the provider. Whoever makes the default the gateway, or removes the default, changes `:133` in the same change or the suite will hold the old behaviour in place.

**3. The soak's "keyed" arm proved nothing, and the rule that follows.** `.github/workflows/soak-leg.yml:41` sets `GROQ_API_KEY: ${{ secrets.GROQ_API_KEY }}`, and the comment above it already says that when the key is absent the chain falls back to the keyless path. Nothing in the leg asserts the key was there, so two arms can measure the same keyless road and be reported as two. The check that would have caught it is in the server log, not in the soak: `callLine` (`src/server/request-log.ts:660-668`) writes `[call] <host> turn=… idx=… model=… prompt_chars=… first_delta=…`, so the host on each call says which road answered and `model=` says which alias was sent. **The rule, for the map and for the next soak:** an arm is only an arm if the log shows the thing that distinguishes it — for a keyed arm, `[call]` lines naming the keyed provider's host for the calls it claims. And a 400 from a bad model name is a routing failure, not provider congestion: `isInvalidModelFailure` (`src/server/free-tier/router.ts:509-512`) exists precisely because a 400 is normally the caller's fault and this one is not, and `soak.mjs`'s congestion pattern (`scripts/soak.mjs:86`) matches 429, 502, 503, 504, quota and rate-limit wording, not a 400.

---

## 26. Recorded 2026-12-18: the 400 explained, the soak made honest, and the desktop told the truth about itself

Twenty commits since `09eb2440`. The finding that matters most is that yesterday's unexplained 400 was ours.

**The empty tool list was the whole of it.** `src/shared/provider-request.ts:49-52`: when `body.tools` is an array of length zero it is deleted from the body, and the function returns the body even when there are no extras, because both roads pass through here. The comment carries the measurement: against `text.pollinations.ai` with model `openai-fast`, no `tools` key is a 200 and `tools: []` is a 400 "Invalid model or alias: \"openai/gpt-6-luna:classic\"" - a refusal that names a model when the field was the problem. That 400 read as a bad model name through a whole soak leg. The other half of the fix is `finalizeProviderBodies` (`src/providers/pi/models.ts:1587`), applied to the runtime at `:1213` and to the memory curator's own runtime at `src/providers/pi/memory-curator.ts:185`, because the curator builds a runtime of its own when no access is resolved and was skipping the finalization.

**The router stopped calling a request-shape 400 provider downtime.** `src/server/free-tier/router.ts`: `lastReason` gained `request-shape` (`:70`), `REQUEST_SHAPE_COOLDOWN_MS` is two minutes (`:135`), and a 400 whose detail matches `isInvalidModelFailure` takes that window at `:445-451`. `INVALID_MODEL_COOLDOWN_MS` and `KEYLESS_INVALID_MODEL_COOLDOWN_MS` are gone. The comment states the cost it removed: on soak leg `50070073378` one such 400 at 14:00:48 closed the only keyless road for the rest of a 5h46m leg, which then made three provider calls and answered nothing. **Still stale in the code:** the comment above that branch (`:442-444`) still says "half an hour", which is the window it used to be.

**The soak can no longer call a refusal a pass.** `scripts/soak.mjs`: `capabilityOutcome` (`:88`) returns `not tested` with `reason: 'provider refused before Mute could answer'` when the reply matches `MODEL_FAILURE` (`:84`) and also `PROVIDER_REFUSAL` (`:85-86`), `fail` for a model failure that is not a refusal, and carries the refusal's own `code` out of the text so a capped answer keeps the word that says which one it was. `errorDetail` (`:78`) keeps `error.cause.code`, because `String(error)` on a `TypeError: fetch failed` is 16 characters of nothing. The quota count now comes from the reply rather than the log (`legVerdict`, `:123`), because the log matcher saw nothing.

**One soak leg at a time.** `.github/workflows/soak.yml:39` sets `group: soak-provider-budget`, shared on purpose, and `:20` keeps `main` out of the trigger paths, so a merge does not start a six-hour measurement. The reason is measured and it is a free-tier fact worth keeping: the anonymous tier allows one reply every 45 seconds per network, so two legs on one provider do not run in parallel, they refuse each other and both read it as congestion (`:30`).

**The desktop stopped claiming a flatpak identity it does not have.** `desktop/main/flatpak-update.mjs` names `MUTE_FLATPAK_ID = 'io.mute.mute'`, the id every flatpak artifact here carries, and the update path needs that id and `MUTE_FLATPAK_UPDATES=on` both. `deployment/release/install.sh` points at `https://github.com/Ansygroup/mute/releases` and fails closed while there is no release; its expected signing identity is the certificate hash in `deployment/release/signing.txt`, which is empty until the first signed Mute build, and an empty one refuses the download instead of trusting any signature. `install.ps1` compares the installer's signer certificate hash with the one the release manifest names, so neither installer carries a vendor name. A repository with no release reads as no update rather than an error, and an update address is trusted only on our own host.

**Weight:** measured at this anchor in §16.

**Not re-read, so not claimed:** the README rewrite (`d0420b5e`, `28d70650`), `desktop/main/updates.mjs` beyond the no-release and own-host rules named above, `deployment/release/desktop-releases.mjs`, `.github/workflows/check.yml`'s Postgres cache change, and `docs/measure.md`. §15 carries them as unverified.

- **Visible names are Mute; the identity is still nod.** Every message the two installers print says
  Mute (`deployment/release/install.sh`, `deployment/release/install.ps1`), while the internal
  identity keeps its value until a migration happens on its own: `pgrep -x nod`, `dev.mute.desktop`,
  the `muteBuild.*` keys and `Contents/MacOS/nod`. A name the owner reads is text; a name the system
  resolves is a definition, and the two move separately.

---

## 27. Recorded 2026-12-19: the follow-up loop

A follow-up is one open request Mute carries until it closes, and the record answers three questions
without the owner remembering anything: what has been done, what the request is waiting on, and whose
turn it is.

- `src/server/follow-ups.ts` — the record and its rules: `openFollowUp`, `recordStep`, `park`,
  `resume`, `closeFollowUp`, `dueFollowUps` and `describeFollowUp`, over a four-call `FollowUpStore`
  port. The state is one of `open`, `waiting`, `blocked`, `done`, and the turn is Mute's, the owner's
  or somebody else's. A parked request must say what it is waiting on and cannot be Mute's turn:
  waiting on yourself is the same as not waiting, and the state would then lie to whoever reads it.
  `nextCheckAt` is what frees the slot, so a request that waits does not hold one. `describeFollowUp`
  is the one line the owner reads instead of remembering: state, turn, what it waits on, the next
  check and the last step. The Postgres store at the bottom of the same file stores what the rules
  decided and decides nothing; `owner_id` is fixed at construction so a store cannot read another
  owner's rows, the table is created on first use, and the state is text rather than an enum so a new
  state does not need a migration. A close needs proof: a step already recorded that shows the result
  happened, or the owner's own words, and `prove` refuses anything else, because "I think I am done"
  is not a result. `stalledFollowUps` lists an open or parked request with no new step for a window
  and never closes it, so a request that went quiet shows up in the report instead of disappearing.
  Nothing in the running product opens a follow-up yet: the run path that does is the next change,
  and this one is the record it writes to.
- `tests/follow-ups.test.ts` — eight cases over an in-memory store, so no database is needed: a new
  record is open on Mute with nothing done; a step is recorded with its time and the line names it; a
  parked request is not due before its check time and is due at it; parking with nothing to wait on is
  refused; a blocked request keeps its reason and hands the turn to the owner; resuming clears what it
  waited on; closing keeps the summary as the last step and a closed record refuses another step or a
  second close; a close with a step index that was never recorded, or with a blank owner
  confirmation, is refused; the owner's words are kept in the closing step; a week-quiet request is
  listed as stalled and is still `waiting` afterwards; and `dueFollowUps` returns only what has come
  due, oldest check first.

---

## 28. Recorded 2026-12-19: the Windows hand, step one

The Windows client is the hands on a Windows machine, and the brain talks to it over the one
interface that already exists: MCP over stdio, the same six tool names the Linux hand declares, so
the run path does not branch on the platform. The plan is `windows-client/PLAN.md` in this
repository; step one is the transport and nothing else.

- `windows-client/` — a Rust crate, `mute-windows-hand`. `src/lib.rs` is the protocol: `handle_line`
  parses one JSON-RPC object and returns at most one line, `handle` answers `initialize`,
  `tools/list` and `tools/call`, and every other method is refused by name with `-32601`. A
  notification with no id gets no reply, and a line that is not JSON gets no reply: a client that
  answers everything is a client that confuses the caller. `TOOLS` is the six names the brain knows,
  and a name outside it is an error result rather than a new tool, because a seventh name would be
  invisible to the runtime rather than useful. `src/main.rs` is the stdio loop and holds no logic.
  Every tool answers `not implemented in this build` for now: this change is the transport, and the
  screen work arrives behind the same names.
- `windows-client/tests/protocol.rs` — nine cases with no screen and no Windows machine: the version
  and server name, exactly the six tool names in order, a description and an object schema on every
  tool, an unknown method refused by name, a notification and a non-JSON line answered with nothing,
  a JSON line answered with exactly one line, an unknown tool as an error result, and a known tool
  saying plainly that this build does not do it yet.
- `.github/workflows/windows-client.yml` — the proof, on `windows-latest` with a stable Rust
  toolchain, `cargo test` in `windows-client/`. It runs only when the crate or its workflow changes,
  so an unrelated merge does not spend a Windows runner.
- `.github/workflows/windows-build.yml` — the download a person clicks, from a `mute-v*` tag.
- `.github/workflows/release-verify.yml` — the published release checked from nothing: the installer downloaded from the release itself, every runtime removed first, the app fetching the split pack and answering a first message. It starts on a `verify/mute-v*` tag push, because a dispatch needs the Actions permission the repository token does not carry, and on dispatch with a tag input; `scripts/verify-release-tag.ts` prints which workflows a tag push will start before the tag exists.
  An Ubuntu job builds the Linux runtime guest with Docker (`pnpm run desktop:windows:prepare`,
  because `desktop/scripts/build-windows.mjs` refuses to run anywhere but Windows x64), and a
  `windows-latest` job builds the app, the Go transport and the NSIS installer
  (`pnpm run desktop:windows:build`, `makensis` from Chocolatey) and publishes `mute-Setup-x64.exe`,
  the runtime pack split into `mute-Runtime-win32-x64.tar.gz.part1` and `.part2` because a release
  asset is capped at 2 GiB and the pack is 3.0 GB, `SHA256SUMS` and `release-win32-x64.json` on that
  tag's release. The installer joins the parts with `copy /b` when the single pack is not beside it,
  so the person puts the three files in one folder and runs the installer. The build is unsigned,
  so SmartScreen warns once on the first run.

---

## 29. Recorded 2026-12-19, second pass: the action loop closed, and four smaller truths

Thirteen commits since `9e7fe290`, nine files added. Two of the additions are subsystems; the rest are corrections the map was carrying wrong or not at all.

**The initiative loop is closed: an action is opened per finding and checked on a later sweep.** `src/server/initiative-sweep.ts:200-212` starts an action for every finding it records, and a start that throws is named `start-action` in the sweep's failures rather than lost. `:213-245` then checks the open actions: an action is skipped until one `tickMs` has passed since it started, its watcher must still be in the sweep's list, and the check is the watcher's own query rather than a model's opinion. `verifyAction` (`:228`) records the verdict, and a contradiction reopens the matter and records a `failed` loop event, which is what the loop's failure streak counts. `src/server/composition.ts:2699-2700` wires `recordVerdict` and `reopen` to the action store. This is the loop the map described as unbuilt: §22's `initiative-verify` entry said "Nothing calls it yet" and now says it was true when written (dated note, not a silent edit). Still without a caller: `initiative-closures.ts` (no import outside itself) and `initiative-slice.ts`'s `createInitiativeSlice` (no import outside itself), both re-checked today rather than assumed.

**Every tool call now leaves a short outcome behind.** `src/runtime/index.ts` computes an `outcome` for each call: the output redacted through `dependencies.redactError`, whitespace flattened to one line, capped at 500 characters, and the error message in the same shape when the call failed. It is stored on `turn_events.outcome`, a column added by `ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS outcome text` (`src/server/db.ts`), typed on the event in `src/shared/execution.ts`, and rendered in the transcript by `src/web/components/live-line.tsx`. The reason is in the code: the owner's report has to say what a call produced, and "it succeeded" is not evidence.

**The browser asks a cold daemon three times before calling it unresponsive.** `src/providers/agent-browser/index.ts:889-900`: `const attempts = 3`, a loop that waits `attempt * 1_000` ms between tries and logs `[browser] start attempt n/3: the daemon returned no JSON yet, waiting for it to finish starting`, failing only at `attempt >= 3`. The retry is logged rather than silent, because a silent retry hides the thing the line exists to make visible.

**The installer has no signing identity and says so.** `deployment/release/install.sh:16` reads the expected certificate hash from `signing.txt` beside the script, and `:201` refuses outright while it is empty: "Mute has no signing identity yet, so a download cannot be verified. Build it from source". `:202` compares the release manifest's `signing.certificateSha256` with that file. `signing.txt` is added empty, and the FIRST-RELEASE TASK note says to fill it in the release that first publishes a signed Mute build. Every message it prints says Mute.

**The container base images come from Google's mirror.** `Dockerfile.browser` and `Dockerfile.workspace` now pull `mirror.gcr.io/library/...` instead of `public.ecr.aws/docker/library/...`, after the registry rate-limited the build. The node digest is unchanged (`sha256:d6aa754f…`); the rust digest differs because it is the mirror's copy of the same tag.

**A Windows hand:** §28. Read against the crate today: `TOOLS` is the six names in `src/lib.rs:15-22`, `handle` refuses every other method with `-32601` (`:32-56`), every tool answers `not implemented in this build`, and `PLAN.md` states that capture, input and overlay targeting are stages 2 to 4 and unwritten.

**The follow-up record is a record with no caller.** Verified rather than assumed: `src/server/follow-ups.ts` is imported only by `tests/follow-ups.test.ts`. §27 says the same and was written by the change that added it; today's pass confirms it against the tree.

**Weight at `2776492a` (2026-12-19).** 2,825 files, 654,011 lines; TypeScript 1,696 files and 444,121 lines: +7 files and +2,076 lines since yesterday, of which the Rust client is 249 lines and the rest is the outcome column, the sweep's action loop and the installer. Tables 76 (new: `follow_ups`), guides 203, lazy-load 763 files with the same five heavy deps dynamic, deps 50 and 52.

**Not re-read, so not claimed:** `src/server/activity.ts` past the one field it gained, `docs/src/pages/next.astro`, `scripts/first-run-acceptance.mjs`, `scripts/lib/browser-driver.mjs`, the five `src/apps/*/plugin.json` files, `src/providers/composio/proxy.ts`, `src/server/integrations.ts` and `src/ports/integrations.ts` beyond the missing-setting message, `docs/measure.md`, and `desktop/scripts/build-app.mjs`.

---

## 29. Recorded 2026-12-19: an error written inside a 200 reply

Some providers answer `200` with the failure written as the reply. Arena's bridge does it: a rejected
reCAPTCHA comes back as a normal completion whose whole text is `[Error: Arena API returned 403]`
with `finish_reason: stop`. Counted as an answer, that spends the free tier's one call and hands the
owner an HTTP code.

- `src/server/free-tier/reply-error.ts` — `providerErrorInReply(text)`: the error text when the whole
  reply is an error, and `null` when it is an answer. Three narrow patterns (a bracketed `[Error: …]`,
  a bare `{"error": …}`, a reply that starts `Error:`), and a 400-character ceiling: a long reply is
  never an error message, because an answer that begins with the word "error" is still an answer.
- `src/server/free-tier/gateway.ts` — `untilContent` now hands back the first content string beside
  the boolean, and the stream path fails over when that string is an error: same path as an empty
  stream, reason `error-reply` instead of `empty`, and a `[free-tier] call <provider> <model> …` line
  that names the provider and quotes the first 200 characters of what it said. Nothing is sent to the
  caller before the decision, so the next hop still answers the same turn.
- `tests/reply-error.test.ts` — an error as the whole reply is a failure, in all three shapes; a real
  answer that talks about an error is not; a long reply that opens with `Error:` is an answer.

---

## 30. Recorded 2026-12-19: api-anything as the optional read layer

API Anything (`goodnight000/api-anything`, MIT, npm `api-anything`) turns a site's own traffic into
a read an agent can call as JSON. The owner's measured reason: reading a page costs 380 ms against
3.13 s through the browser, and less of it reaches the model's context. It is optional, behind a
flag, and not part of the main path until it is measured there.

- `src/server/api-anything/index.ts` — the owner's rules in one place. `apiAnythingArgs` builds the
  argv for `serve`, `mcp`, `call` and `setup`: the version is pinned to `0.8.0`, `serve` and `mcp`
  always carry `--no-learn`, `setup` always carries `--no-share`, and a write, a sign-in, a cookie
  import or a share (`--allow-writes`, `login`, `import`, `--cookies`, `--share`, `--learn`) is
  refused by name rather than filtered out, so a caller that asks for one hears about it.
  `planAfterCall` turns one answer into the next step: a drift is a re-learn and never a retry,
  because retrying the same learned operation against a changed site fails the same way and spends
  another request; a plain failure is reported as it is; an answer is an answer.
- `tests/api-anything.test.ts` — the two rules the owner asked to be tested: every server this build
  starts is read-only and pinned, and a drift is a re-learn, not a retry. Also: setup shares nothing
  and never signs in, a refused flag is refused by name, and a call carries its site and operation.

Measured from this sandbox on 2026-12-19, api-anything 0.8.0, one call: `call hacker-news search
query=sqlite --fields title,url --max-tier 1` answered 30 rows, the tool reported `ms: 900`, and the
wall clock was 1.038 s including Node startup. That is api-anything's own number, not a comparison:
the browser figure above is the owner's measurement, not one taken here.

---

## 31. Recorded 2026-12-19: the free plan's own refusals, and the user agent Groq accepts

Two facts the chain has to carry, both measured on 2026-12-19 against the live providers.

- `src/server/free-tier/providers.ts` — `freePlanBlocked(model)` keeps a Workers AI model that
  answers 403 "not available on the Workers Free plan" out of the chain: kimi-k2.6, kimi-k2.7-code,
  glm-5.2, glm-5.3, deepseek-v4-flash-0731, deepseek-v4.1-flash, deepseek-v4-pro-0813,
  inkling-2-small, and three that failed a different way (qwen3.8-27b timed out at 40 s, glm-4.7-flash
  and gemma-4-26b spent 700 reasoning tokens and never answered). The list only applies to a `@cf/`
  id, because another provider serving a model with the same name is not this plan.
- `browserUserAgent` is the string Groq is called with: a Python user agent answers 403 with code
  1010 before the request reaches the model. Nothing about the request's content changes.
- `tests/free-tier-free-plan.test.ts` — a blocked Workers AI id never routes, the same name from
  another provider still does, and every groq hop carries the browser user agent.

## 32. Recorded 2026-12-19: the tool-generation skill

A program with a window and no command line is a program an agent cannot use. `tool-generation` is
the procedure for turning one into a CLI, taken from CLI-Anything's HARNESS.md (`HKUDS/CLI-Anything`,
Apache-2.0) as a **spec**, not as a generator: the project's own generator was tried and its output
was not trusted.

- `src/runtime/skills/tool-generation/SKILL.md` — the SOP in four steps (read the program, design the
  surface, build data first then probes then mutations, plan the tests before writing them) and the
  six rules the owner added after the trial: no hub adopted as a block, one CLI installed when the
  work needs it and compared against the original program before it touches anyone's work,
  conversions go to the real converter (`soffice`) with Mute's own job and verification layer on top,
  verification checks content (text, page count, image dimensions) and never magic bytes, a generated
  `SKILL.md` gets a correction pass, and no automatic generation pipeline until the chain carries a
  cheap strong code model. The evidence behind those rules is kept in the skill itself: 15,615 bytes
  against 29,549 with the image missing, 15 pages out as 12, a corrupt `.docx` returning `ok: true`
  with exit 0 and a 122 KB PDF of garbage, and a generator that emitted a wrong package name and
  commands that do not exist.

---

## 33. Recorded 2026-12-19: the free local voice loop

The owner's criterion is a first reply under one second, a voice that is not a robot, and an
interruption that works, with no paid voice and no key. Today the loop pays a process spawn and a
model load per utterance, because `src/providers/local-voice/index.ts` spawns whisper.cpp for every
chunk. This section records the prototype that removes both, and the numbers it was measured at.

- `src/providers/local-voice/jarvis/loop.ts` — one clock for the whole turn: the VAD opens it, the
  silence window closes it, and speech to text starts early inside that window so the transcript is
  already there when the person stops. `firstAudioMs` is the number the owner feels: silence he
  makes, to the first sound he hears. The reply is a parameter, so the loop can be measured with a
  stand-in and wired to the real chain later without touching the timing code.
- `src/providers/local-voice/jarvis/silero.ts` — Silero VAD (MIT) at 512 samples, 32 ms. The runtime
  comes from `onnxRuntime()` in `src/providers/local-tts/runtime.ts`, not from a direct
  `onnxruntime-node` import, so the VAD starts wherever the voice starts: native install, a directory
  named by `LOCAL_VOICE_RUNTIME`, or WebAssembly. A direct import would have been a second, quieter
  answer to a question the voice had already answered.
- `src/providers/local-voice/jarvis/stt.ts` — Whisper int8 in process through `sherpa-onnx-node`
  (Apache-2.0, weights MIT). That package is not a dependency of this repository yet, so it is
  required inside the constructor and its failure names the package: a build without it still
  type-checks and still loads the module.
- `src/providers/local-voice/jarvis/wake.ts` — the wake word is a phrase test on the transcript, so it
  costs no second model and no download. Two rules came out of the measurement and are now held by
  tests: whisper writes "يميوت" as one token, so a leading "يا"/"ي" is split off before the name is
  compared; and the merged form only counts at the start of an utterance, because "يموت" ("he dies")
  is an ordinary word, and the clip "الفيلم ده يموت من الضحك" woke the assistant before that rule.
- `src/providers/local-voice/jarvis/bench.ts` — the run that produced the table in
  `docs/voice/jarvis-local-stack.md`, with its raw JSON in `evidence/`. It takes the model root as
  `--root`, not as an environment variable: this file sits under `src/providers`, where configuration
  belongs to server composition.
- `tests/jarvis-voice.test.ts` — the matcher, the WAV round trip and the frame clock, with no model
  loaded, so the ordinary test pass holds the rules the measurement established.

Measured on 1 vCPU, synthetic audio from Mute's own Arabic voice: first sound after the person stops
speaking falls from 2.15–2.36 s to 0.57–0.83 s (tiny int8) and from 2.85–3.52 s to 0.93–1.11 s (base
int8), at a 500 ms silence window with the early transcript. The reply stage is a stub in those
numbers; with a real first token at 300 ms the tiny path lands at 0.87–1.13 s, which is why a
pre-rendered acknowledgment is a product decision still open. Memory is 457–470 MB, and speech to
text blocks the event loop for its 450–1000 ms, so the decoder moves to a worker thread before this
carries a real microphone.

---

## 34. Governing rule recorded 2026-12-19: one white surface, voice first, everything else a card

The owner's rule, in his words: Mute is **one white surface** with **voice first**, and everything else is a **card that opens in place (خش) and collapses (ارجع)**. No second window, no page routes, no chat surface separate from the work. This section is the rule and the retirement list it implies; it is a product decision, not something read out of the code, and the code below is what conflicts with it today.

**What already matches.** One renderer, one React tree (`src/web/app.tsx`), and the server serves no page routes at all: `src/server/app.ts` has no `sendFile` and no `index.html` route, so every path is the same bundle resolved in the client. Cards already exist as components that open in place: `presentation-cards.tsx`, `action-card.tsx`, `attachment-card.tsx`, `integration-card.tsx`, `survey-card.tsx`, `vault-card.tsx`, `shared-message-card.tsx`, `bug-report-card.tsx`. `aria-expanded` is already used across `account-settings`, `chat-tools`, `composer`, `editor-formatting`, `feedback-diagnostics` and others. Voice has a foothold on the surface: the composer's press-and-hold microphone (`src/web/components/composer.tsx:861-885`, `use-voice-recorder`), and since 2026-12-19 the voice loop itself runs in process on the free tier (§33). What the rule adds is the hierarchy: today the composer is a text field with a microphone beside it, not a surface whose first move is speech.

**What conflicts, as a retirement list for the dev lead.**

1. **Six sidebar page routes.** `src/web/lib/navigation.ts:11-19`: `/` (Chat), `/tasks` (Scheduled), `/apps`, `/channels`, `/usage`, `/vault`, `/templates`. `/` is the surface. The other six are pages today and are what the rule turns into cards that open in place. A seventh path, `/features`, is already a redirect to `/` (`navigation.ts:22`), which is the shape the rest should take.
2. **Eight settings routes.** `src/web/components/account-settings.tsx:47-59`: `/settings`, `/settings/notifications`, `/settings/models`, `/settings/voice`, `/settings/memory`, `/settings/rules`, `/settings/computer-use`, `/settings/privacy`. Each is a page path with its own tab id; the rule makes each one a card on the surface.
3. **The remaining routed screens.** `/onboarding` (fifteen page components under `src/web/pages/`, with the onboarding set in `src/web/pages/onboarding`), `/privacy`, `/browser`, `/payments/:id`, `/memory` (which already redirects to `/settings/memory` at `src/web/app.tsx:571-572`), `/prepared/:id` (`preparedWorkId` in `src/shared/app-links.ts`), and `/not-found`. `/onboarding` is the one that is a sequence rather than a destination, so retiring it is a design decision before it is a routing one.
4. **Two desktop windows.** `desktop/main/main.mjs:1227` builds `setupWindow` (title 'Mute', partition `nod-settings`, preload `preload/index.cjs`) and `:1368` builds `engineWindow` (partition `clientPartition`, preload `preload/engine.cjs`). Two windows, two partitions, two preloads, one title between them. The rule allows one.
5. **A third window that is not a surface.** `desktop/main/computer-overlay.mjs:46` creates the computer-use overlay. It is a window over the screen, not a place the owner works, and the owner's decision (below) is that it stays one: it draws on his own screen and is not Mute's surface.

**The owner's decisions, 2026-12-19, and no longer open.**

1. **Settings is one card with sections, not a stack.** The owner approved it on screen 40: a short list of lines with one destructive line at the end. Not eight cards, and not a settings page. The eight `/settings/*` routes above are what this retires.
2. **Onboarding is the first card on the surface, not a modal.** A modal is a second surface, which the rule forbids. `/onboarding` and the sequence under `src/web/pages/onboarding` become that card.
3. **The six destinations keep their names as cards.** They stop being places the owner navigates to and become things he asks for: the word stays, the route does not.
4. **The computer-use overlay stays a window.** It draws on the owner's own screen and is not Mute's surface, so the window is not a second surface of the product.

These are the owner's calls, relayed through main, and the map records them as decisions rather than as open questions. What is left is execution: the retirement list above, in whatever order the dev lead chooses.

---

## 35. Recorded 2026-12-19: the versioned copy the owner runs

Until now `pnpm start` ran the tree on disk, so the running code was the code being edited and
nothing stood between a bad edit and the next turn. This section records the replacement: a complete,
immutable copy per version, and a pointer that moves by one atomic rename.

- `src/server/versions.ts` — `prepareVersion` copies a built tree into `versions/<sha>/` and writes its
  manifest; `promoteVersion` moves the `current` pointer by writing a temporary file and renaming it,
  so there is no half-written pointer and no half-updated product; `rollbackVersion` moves the pointer
  back to the version before this one, and nothing is rebuilt; `pruneVersions` keeps the newest five
  and never deletes the version the pointer is on, because a rollback target that was just deleted is
  not a rollback. Preparation stamps `createdAt` strictly increasing, so two versions built in the
  same millisecond still have a total order and pruning is deterministic.
- `promotionRefusal` is the gate list as code, not prose: build and tests green, no test that used to
  pass now skipped, first token and card p95 no worse than the previous version by more than 5%, the
  route/command equivalence, and a schema change that is additive only. A version with no manifest or
  no gate results is refused, and the pointer does not move.
- `scripts/versions.ts` — the command line over the same functions (`current`, `list`, `prepare`,
  `promote`, `rollback`, `prune`), so a promotion made by hand and one made by the evolution loop are
  the same code path. A refusal prints its reason and exits non-zero instead of throwing a stack.
- `tests/versions.test.ts` — seven cases against a temporary directory: the copy arrives complete, the
  pointer starts empty, promotion moves it and leaves the previous version, a version without gates is
  refused and the pointer stays, each gate refuses with its own reason, rollback is a pointer move
  with both trees untouched, the newest five stay with the pointer protected, and a directory name
  that is not a sha is refused before anything is written.

---

## 36. Recorded 2026-12-20: the surface is being built, and the rest of the day

Fifty-nine commits since `2776492a`, 85 files added. The one that matters is that the rule in §34 stopped being a plan.

**The conversation surface exists now (#963, #966).** `src/web/components/conversation-frame.tsx` (34 lines) is the chat route's own chrome, and the comment states what it is not: "no rail, no search, no report button, no panel toggle and no gear, because the owner removed all of them from this screen". It is one brand line at the top, the conversation, and one Settings line at the bottom, and `src/web/app.tsx:300-340` renders the chat inside it. `sidebar-toggle.tsx` and its CSS are deleted.

- `src/web/components/request-panel.tsx` (326 lines) — one request shown as the steps the task actually took. The steps are the task's own step records, a step's time is when its event was recorded, and the right-hand facts are the task's state, next check, waits and result; a fact the task does not have is left out rather than filled in. Phases are `Open`, `Working`, `Waiting`, `Done`, and the panel opens narrow and expands in place (`request-panel.css`).
- `src/web/components/work-panel.tsx` (166 lines) — what Mute is doing now, what it is waiting on, and how much it remembers, all read from the app's own records: running items from the reported activity plus open tasks, requests as open tasks with their real state and update time, memory as the count the memory view returns. A section with nothing in it says so.

**What is not done from §34's list.** `src/web/lib/navigation.ts:11-19` still declares the six destinations as routes, `src/web/components/sidebar.tsx` still exists (433 lines), and `/tasks`, `/apps`, `/channels`, `/usage`, `/vault`, `/templates` and the eight `/settings/*` paths still resolve. The chat route became the surface; the other six are still places. §34's list is the remaining work, not a description of the past.

**A vendored renderer, measured (#886).** `skills/explainer-video/` is a whole renderer checked in: `engine/core/` (render, audio, MCP studio, three.js runtimes), `render.mjs`, `NOTICE`, `LICENSE`. Its own measurement is in `SKILL.md`: one rendered minute costs about 19.5 minutes of wall clock on the machine it was measured on (4.000 s of 1920x1080 at 30 fps in 78.164 s, 120 frames, style `3d-globe-network`), which is why it runs as a background job. No model call and no key.

**The product is Mute, and its assets say so (#950).** `desktop/assets/nod-*` are deleted and `mute-*` added (macOS png and svg, a Windows `.ico`), the docs assets gained `mute-lockup.svg` and `mute-lockup-dark.svg`, `src/web/components/brand.tsx` renders the mark and the word, and the Windows installer registers under Mute with Ansy Group as publisher. The installers, the security policy and the product documentation now say Mute; the identifiers and the Windows update staging keep the old names, which §15 carries as a known gap.

**Three more roads in the free-tier chain, each gated by its own policy.** `src/server/free-tier/providers.ts`: `experiential` (`:216-230`) is OpenAI-compatible with `trainingPolicy: 'yes'`, so it is never a silent fallback — `silentFallbackModels` drops every provider whose policy is `yes`, and it is reached only as an explicit step behind the keyed roads that do not train; `cohere` (`:261-274`) is the same policy and `devOnly: true`, with the trial's own numbers (1,000 calls a month, 20 requests a minute, first byte 0.06 s measured 2026-12-19); and Groq now carries `browserUserAgent: true` (`:66-73`), because it answers 403 with code 1010 to a client that is not a browser (`:29-33`).

**Numbering fix.** Two sections were numbered 31: the free plan's own refusals, and the first real turn measured like the stub. The second is now §37, and its text is unchanged.

**Weight at `eb68ea97` (2026-12-20).** 2,900 files, 674,793 lines; TypeScript 1,717 files and 447,029 lines: +75 files and +20,782 lines since yesterday. Most of it is `skills/explainer-video/` (a vendored renderer, its own engine and assets) and the voice work under `src/providers/local-voice/jarvis/`. Tables 76, guides 203, lazy-load 775 files with the same five heavy deps dynamic. §16 carries the dated line.

**Not re-read, so not claimed:** `src/server/api-anything/index.ts` beyond §30, the `live-turn`, `windows-build` and `explainer-video-measure` workflows, `.github/measure/verdict.sh`, `docs/voice/jarvis-local-stack.md` and its six evidence files, `src/shared/action-claims.ts`, `src/shared/permission-rules.ts`, and the desktop build scripts that the Windows release touched.

---

## 37. Recorded 2026-12-19: the first real turn, measured the way the stub is measured

The `first-run-chat` job sends one message and records the time from send to a painted bubble, but
its model is the local stub in `scripts/synthetic-model-server.mjs`, so its number measures the
plumbing and not a provider. The claim that step 1 is fast is a claim about a real model, so the
same script now runs in two modes and the live one names what it measured.

- `scripts/first-run-chat-acceptance.mjs` — `FIRST_RUN_LIVE=1` finds the reply as the newest
  `.message-assistant` bubble instead of by its sentence, and refuses to count the welcome block by
  counting the assistant bubbles before it sends. `FIRST_RUN_PROVIDER` and `FIRST_RUN_MODEL` are
  recorded in `report.json` beside the timeline, and the last ten `[call]` lines from the server log
  are recorded with them, so the host that answered is in the evidence rather than in a claim.
- `.github/workflows/live-turn.yml` — dispatch-only, because each run spends one request on the free
  quota and a refusal is a measurement that did not happen rather than a failure of the product. It
  registers the repository's Google AI Studio key through `POST /api/models/keys`, selects the first
  model the catalog lists for that connection through `PUT /api/models/selection`, and runs the
  script in live mode. It fails before starting the app when the key is absent, rather than measuring
  the keyless road and calling it a keyed one.

The rule from section 26 holds here: an arm is only an arm if the log shows the thing that
distinguishes it, so a live run is read from its `[call]` host and model, never from the job's name.

---

---

## 38. Recorded 2026-12-20, second pass: the Windows first-run check, the attach mode, and what is in the root

Fourteen commits since `eb68ea97`. One new check, one new capability in an existing helper, one workflow, and a pile of files in the repository root that nobody meant to publish.

**Attaching to a running browser needs the socket path, not only the port (2026-12-20).** `scripts/lib/browser-driver.mjs` builds its CDP socket as `ws://127.0.0.1:<port><path>`. In the launch path the path comes from the browser's own `DevTools listening on …` line; in the attach path it was left undefined, so the address read `ws://127.0.0.1:9222undefined` and the check died with `TypeError: Invalid URL` one line after the port answered (release-verify run 50677094583). `attachedSocketPath(port)` now reads `http://127.0.0.1:<port>/json/version` and returns the path from `webSocketDebuggerUrl`; `tests/browser-attach.test.ts` pins it.

**A first-run check for the installed Windows app.** `scripts/first-run-chat-windows.mjs` drives the app's own window instead of a dev server: a packaged app never prints its access value, because `desktop/main/main.mjs:3202` keeps it in memory and hands it to the engine as `MUTE_DESKTOP_AUTH_TOKEN`, so the honest proof is to attach to the debugging port the app was started with (`MUTE_DEBUG_PORT`, default 9222) and type into the composer a person would use. It proves the window, the engine behind it, the runtime download and one reply, together, and it says plainly that it proves nothing about a real provider's answer quality. Since #1039 a key is the only road that carries a turn, so the check now connects one the way the screen says - Settings > Models, Add connection, Google Gemini, the paste box, Connect - from `MUTE_VERIFY_KEY` (release-verify passes `secrets.GOOGLE_AI_STUDIO_API_KEY`), and it fails in one line when no key is given instead of waiting its 300 s reply deadline for a reply the app is right to refuse.

**The check typed into a button, not a composer (2026-12-21).** A thread on a fresh install draws a resting circle until someone asks to talk: `src/web/pages/chat.tsx:2995` renders `.composer-circle` while `composerOpen` is false, and only the click mounts the editor. `composer()` accepted that circle as a composer, so `typeMessage` focused a button, `Input.insertText` put the text nowhere, Enter did nothing, and the check still printed "message sent from the window". Release-verify run 50709207508 is the measurement: message sent at 01:48:27Z after `Local runtime prepared. ms=281241`, and the app logged no line about it for five minutes. `openComposer()` now clicks the circle and waits for a real editor, `typeMessage` reads the text back out of it and refuses a composer that did not take it, and the reply timeout reports how many of its own messages and answers the page holds plus the first 400 characters of what it says.

**Every wait in the first-run check carries its own deadline (2026-12-21).** Release-verify run 50693366874 entered the step that drives the app and never left it: 46 minutes in one step, and GitHub archived no log for the run at all, so the step reported no reason. Two waits there had no deadline of their own. `Cdp.open` awaited a socket that could neither open nor error, so `scripts/lib/browser-driver.mjs` now refuses a socket that has not opened within 30 seconds. The other was a runtime wait that polled one log path chosen by the runner; that path is gone. The wait itself is back and has to be, because the window's composer exists long before the engine behind it: run 50701808316 typed a message at 00:37:05 while the app logged `Local runtime prepared. ms=215380` at 00:40:25, and the five-minute reply clock expired with 100 seconds of runtime life behind it. So the check now reads every `.log` under the app data folder, whatever path the app picked, waits for the app's own `Local runtime prepared.` line before it attaches or types, bounded by `FIRST_RUN_PREPARE_DEADLINE_MS` (10 minutes) and printing the app's last line every 15 seconds, then walks bounded by `FIRST_RUN_RUNTIME_DEADLINE_MS` (15 minutes), while a watchdog fails the whole check at `FIRST_RUN_TOTAL_BUDGET_MS` (20 minutes) with those same lines, so a step that cannot finish still says why.

**The browser driver can attach instead of launching.** `scripts/lib/browser-driver.mjs` gained `attachTo`: with it set, the driver connects to an already-running app's debugging port, picks the first `page` target that is not `devtools://`, and never starts Chrome, never kills it and never removes a profile. Without it, behaviour is unchanged. That is what lets one driver serve both a dev server and an installed app.

**`release-verify` proves a published release from nothing** (`.github/workflows/release-verify.yml`): it starts on a `verify/mute-v*` tag push, because a dispatch needs the Actions permission the repository token does not carry, and on a dispatch with a tag input. It downloads the installer from the release itself, removes any runtime already on the machine, and requires the app to fetch the 3 GB pack in parts, join it, pass its own sha256 check, open, and answer a first message. A tag push rather than a merge, so a slow Windows run never blocks an edition; `scripts/verify-release-tag.ts` prints which workflows a tag will start before the tag is pushed.

**Thirty-eight files sat in the repository root, working scripts rather than product, and they are gone (2026-12-20).** `rv.sh`, `tag.sh`, `tag2.sh`, `tag3.sh`, `prrv.sh`, `prvt.sh`, `prvwin.sh`, `dispatch.sh`, `facts.sh`, `assets.sh`, `check.sh` and the rest were shell helpers that read a GitHub token out of `/home/sandbox/.vault/.../password` and called the API by hand; `attach.py`, `fixpath.py`, `reorder2.py`, `prefix.py` and `addlog.py` were one-off editors that rewrote a file in place. Thirteen of the thirty-eight rewrote a tracked file: nine patched `.github/workflows/release-verify.yml`, `attach.py` patched `scripts/lib/browser-driver.mjs`, and `narrow.py`, `narrow2.py` and `narrow3.py` patched `src/shared/failure-text.ts` and its test, so a change could reach a branch with no pull request reviewing it. Nothing in the repository referenced any of them. One step in that pile is still needed — moving the `verify/mute-v<version>` tag onto a commit to start the check — and it is `scripts/verify-release-tag.ts` now, which prints the workflows a tag starts and refuses a tag that would start `windows-build.yml`. `attach.py` is not needed: the `attachTo` option it patched in is in `scripts/lib/browser-driver.mjs`. `tests/repository-root.test.ts` keeps the root clean by failing when a `.sh` or `.py` file appears there.

**Weight at `05d1c96c` (2026-12-20).** 2,941 files, 676,431 lines; TypeScript 1,717 files and 447,087 lines: +41 files and +1,638 lines since the morning pass, which is 38 root scripts plus the Windows check and the workflow. Tables 76, guides 203. §16 carries the dated line.

---

## 39. Recorded 2026-12-21: the root guarded, a rename that broke sign-in, and the free tier's own names

Thirty-two commits since `05d1c96c`. Three of them are corrections to what the map recorded yesterday, and one is the free tier admitting what it does.

**The root is empty and now stays empty.** All 38 scripts are deleted (`#989`) and `tests/repository-root.test.ts` (27 lines) refuses a new one. The test's comment carries the numbers §38 now records: thirteen of the thirty-eight rewrote a tracked file, nine of them `.github/workflows/release-verify.yml`, and one edited `scripts/lib/browser-driver.mjs` directly, so a change could reach a branch with no pull request anyone reviewed. A script worth keeping belongs in `scripts/`, where it is reviewed with the change that adds it.

**A rename broke every sign-in, and two tests hold the two spellings together.** `#972` renamed the owner-visible "nod" to "Mute" and took a request header with it: the sign-in bridge page sent `X-Mute-Bridge` while the route that answers it still required `x-nod-bridge`, so every sign-in was refused 403 and `check-live` stayed red for thirty consecutive runs. The header was never user-visible, which is why the rename had no reason to touch it. `tests/bridge-header.test.ts` (30 lines) reads both spellings out of their files and compares them; `tests/wire-names.test.ts` (72 lines) fails the build when any wire name is live under two spellings.

**A tag one keystroke from a 3 GB build.** `scripts/verify-release-tag.ts` (189 lines) exists because two patterns sit next to each other: `windows-build` runs on `mute-v*`, `release-verify` runs on `verify/mute-v*`, and a tag pushed under the wrong name starts a full Windows release build nobody asked for, which is what happened on 2026-12-20. The script prints which workflows a tag push will start, refuses a tag that would start the release build, and only then pushes.

**The free tier refuses its own published names, and the product now says so.** `docs/known-issues.md` carries the measurement: `text.pollinations.ai/models` publishes `openai-fast` with `openai` among its aliases, and on 2026-12-21 the same body and headers answered 200 in 0.37 s at 03:14 and 03:16 and then `400 Invalid model or alias: "openai/gpt-6-luna:classic"` at 04:11. `#1027` adds `refusedModelLine` (`src/shared/failure-text.ts`), so the owner reads that the free model was refused by the service and that a connection of his own is the way past it, instead of the busy line's promise that it clears in a minute. The router's `request-shape` classification (§26) still holds; what changed is the sentence the owner sees.

**The Windows first-run check took eleven fixes in a day** (`#992`-`#1014`, `#1015`). It downloads the runtime from the parts and the size the release manifest publishes, honours `MUTE_DEBUG_PORT` only in a packaged build, attaches to the browser socket path the app publishes (`attachedSocketPath`, pinned by `tests/browser-attach.test.ts`), drives the app page rather than the setup window it replaces, types only after the app reports its runtime prepared, bounds every wait, and reports its own error instead of a `TypeError` from a close. It also connects a key through Settings > Models, since #1039 left the free endpoint no road that carries a turn, so a reply can be proved at all.

**Weight at `5eb35cef` (2026-12-21).** 2,909 files, 676,771 lines; TypeScript 1,723 files and 447,662 lines. Since `05d1c96c`: 32 files fewer and 340 lines more, because 38 root scripts left and six files arrived. The root holds no `.sh` or `.py` file for the first time. Tables 76, guides 203.

**Not re-read, so not claimed:** `desktop/runtime/assets.mjs` and `desktop/runtime/windows.mjs` past the manifest rules named above, `desktop/main/updates.mjs`, `.github/workflows/windows-build.yml` and `release-verify.yml` past the tag patterns, and `AGENTS.md`.

---

## 40. Recorded 2026-12-21, second pass: the keyless body had more than one wrong field

Twelve commits since `7fdf4b7a`. The important one corrects the map's own account of the free-tier 400.

**The empty `tools` array was one of six fields, not the cause.** `outboundBody` (`src/server/free-tier/gateway.ts:631`) normalizes the body for the two roads whose envelope we own, and for the pollinations keyless road it drops `tools`, `tool_choice`, `parallel_tool_calls`, `stream`, `stream_options`, `store`, `max_completion_tokens` and `max_tokens`, and folds a system message into the first message that is not one (`foldSystemMessages`, `:610-629`). Each field has its own measurement in the comment: `tools` on 2026-12-18 (a real tool list was a 400 in 1194 ms, the same body without it a 200), `tool_choice` alone on 2026-12-18, a system message on 2026-12-18, and the output budget on 2026-12-21 (`#1032`): the same body with `max_tokens: 512` is a 400 "Invalid model or alias" and without it a 200, 47 seconds apart so the road's 45-second window cannot explain the difference. The `flm` road sends no budget at all (`:641-647`, measured 2026-12-18: with the app's budget the reply arrived in 1.4 s and ended at the limit).

**What that does to §26 and §39.** The empty-`tools` rule in `src/shared/provider-request.ts` is still right and still needed: it is the one place both roads pass through, and it stops an empty list being sent. But it is not the whole story, and neither is the router's `request-shape` classification on its own. The alias 400 the free tier kept returning came from any one of the fields above, and the log now says which: `loggedReason` (`:591-602`) records a 400 that carried tools as `body-rejected tools=N`, and a `request-shape` reason as `body-rejected`, so the next reader does not have to reconstruct a field from a message about a model.

**The engine's own lines are kept now.** `desktop/main/engine-log.mjs` (53 lines) appends the engine's provider lines, redacted, to the profile's Logs folder, because they were drained and thrown away: a failed first run said "every provider is busy" with nothing behind it. `tests/engine-log.test.mjs` pins it, and `#1033` keeps the provider lines in the release workflow.

**Two measurement scripts, both about honesty rather than numbers.** `scripts/ceiling-drift.mjs` (123 lines) reads `.github/measure/baselines.json` and flags a measured value that has sat far below its ceiling for several rows in a row, because a ceiling that stopped protecting is a gate that cannot fail. `scripts/record-real-turn.mjs` (90 lines) reads the live-turn run's report and appends one row to the table in `docs/measure.md`; a run with no real reply is recorded as a run with no real reply, with the count beside it, and nothing is invented. `#1035` then made the self-check be refused for the same budget a turn is refused for, so the check cannot pass where a turn would not.

**Releases 0.10.17 and 0.10.18** (`#1033`, `#1036`) are desktop version bumps; the map does not track release numbers, only the paths that produce them.

**Correction the same afternoon (#1040, merged as `805ad58c`).** The section above is right about the fields and wrong about the size, and the size is the larger fact. The keyless road's ceiling was `requestChars: 16_000`, taken from the provider's own 413 body of 2026-12-07. Measured on 2026-12-21, 46 seconds apart so the road's own window cannot explain a refusal: a 27-character message answered 200, and 39, 53, 65, 113, 200 and 4,451 characters were each refused with `400 Invalid model or alias`. So the road now carries `requestChars: 27` (`src/server/free-tier/providers.ts:288-299`), the largest message anybody has seen it answer, and `carriesTurn: false` (`:300-301`), which is a new field in the provider record (`router.ts:31-40`). The gateway's inbound ceiling is now the lowest ceiling among the roads that carry a turn (`gateway.ts`, the fit calculation), because the 27-character road otherwise trimmed every real turn to 27 and then refused it with the over-budget sentence before a keyed provider was ever asked — measured on the 0.10.18 chain. A request that no road was attempted for now answers `noRouteBody()` instead of a sentence describing a walk nobody took.

**What that makes stale, named rather than fixed:** the 16,000 figure still appears in five comments — `src/providers/pi/index.ts:54`, `:515` and `:1545` (the lite-prompt rationale rests on it), `src/server/free-tier/gateway.ts:931`, and `src/server/free-tier/providers.ts:290` where it is now quoted as the number that was wrong. §26's sentence about a 16,000-character request and the lite prompt spending 4,912 characters of it describes a budget the keyless road does not have. The lite prompt may still be the right choice, but its stated reason is now a number the same day's measurement contradicted, and that is the next thing to settle.

**Weight at `f2725f51` (2026-12-21, second measurement).** 2,915 files, 677,472 lines; TypeScript 1,725 files and 447,951 lines: +6 files and +701 lines since the morning pass, which is the engine log, the two measure scripts and their tests. Tables 76, guides 203.

---

## 41. Recorded 2026-12-19: the voice loop's second and third rounds

The prototype in §33 answered one question: how long the silence is before Mute speaks. Rounds two and
three answer the ones that follow, and each has a file and a number behind it.

- `src/providers/local-voice/jarvis/mic.ts` — the microphone adapter: 16 kHz mono frames in the shape
  the VAD already eats, from the desktop client's recorder, so the loop is not tied to a bench file.
- `src/providers/local-voice/jarvis/stt-worker.mjs` and `stt-worker-client.ts` — the decode in a worker
  thread. `sherpa-onnx-node` is synchronous, so on the main thread it blocks the loop for its 450-1000
  ms; the worker takes one request at a time and the loop stays free for barge-in.
- `src/providers/local-voice/jarvis/reply.ts` — the reply as clauses: the first clause is spoken while
  the rest is still being generated, which is what makes the first sound early without a faster model.
- `src/providers/local-voice/jarvis/transliterate.ts` and `english.ts` — a Latin word inside an Arabic
  sentence is rewritten into Arabic letters before it reaches the voice, because the phoneme inventory
  is Arabic and a dropped word is a hole the owner hears. `english.ts` is the same problem in reverse.
- `src/providers/local-voice/jarvis/mix.ts` — the reply and the microphone mixed for the bench, so a
  measured turn is the audio a person would actually hear.
- `src/providers/local-voice/jarvis/bench2.ts` and `bench3.ts` — the two later measurement runs; their
  raw JSON is in `docs/voice/evidence/`, and `docs/voice/jarvis-local-stack.md` carries the tables.
- `src/providers/local-voice/jarvis/real.ts` and `wake-real.ts` — the same loop and the same matcher run
  on recordings of a real human voice instead of Mute's synthetic one, because a synthetic clip cannot
  tell you whether the VAD and the matcher survive a room.
- `.github/workflows/jarvis-windows.yml` — the bench on `windows-latest`, which is the only way this
  repository gets a real Windows number instead of an estimate: it downloads the models, installs the
  two native packages and writes the run's numbers into the job summary.

## 42. Recorded 2026-12-30: the first launch no longer pays for the private computer

The measured 0.10.30 first run spent 108.6 s preparing the private computer (`Local runtime prepared.
ms=108588`) while its chat window was created at 14,635 ms; the 125 s the number is quoted as is that
span plus the launch before it. The computer is a WSL2/Lima VM holding Docker, the workspace and the
browser. It is not a model, and nothing in startup prepares one: `llmReady` is
`adapters.model.configured` (`src/server/composition.ts`).

What changed: `desktop/main/lifecycle.mjs` no longer prepares the computer from `start` or from
`warmup`, and `desktop/main/startup-gate.mjs` replaces `waitForFirstScreen` with
`createComputerTrigger`. Two signals start it, and neither competes with a turn being answered:
`need`, when a tool reaches for the computer while it is not there (`computer.ready()` in
`src/server/computer-readiness.ts` posts `mute-computer-needed`), and `idle`, when the first turn
finishes (`mute-working` false in `desktop/main/main.mjs`). A turn _starting_ is deliberately not a
trigger: 3 GB of download and import at that moment would move the contention from the window to the
answer, which is a worse trade. The press no longer starts it either, and the 120 s bound is gone,
because a machine with no window now gets a computer the moment anything asks for one.

What still waits for it, unchanged: a profile whose saved data has to move into the computer, because
`serve` blocks on the move; and every workspace command and browser call, which await
`computer.ready()` and are answered with "Your private computer is still arriving" until it lands
(`src/server/computer-readiness.ts`).

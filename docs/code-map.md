# Code map

Where each subsystem lives, what it does, how it is wired, and what it stores.

- Anchor: `main` at `3f6d77fe` (2026-12-08). The first version was written at `af4ef33`; this pass folded in the 31 commits between them. Line numbers are from the anchor and drift with edits; paths are the stable part.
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
- `src/server/index.ts` — process entry. `createDefaultAdapters(process.env, computer)` then `createApplication(...)`; Vite middleware in dev, `@fastify/static` plus SPA fallback in production; SIGINT/SIGTERM shutdown closes the app and the pool; desktop handshake over `parentPort` (`nod-starting`, `nod-runtime`, `nod-ready`).
- `src/server/config.ts` — env contract: `NOD_DATA_ROOT` (default `.local`), `DATABASE_URL`, `NOD_WEB_ROOT` (default `dist/web`), `NOD_DESKTOP`, `NOD_DESKTOP_OWNER_ID`, `NOD_DESKTOP_AUTH_TOKEN`, `NOD_ENVIRONMENT`; owner id is `local-development` unless desktop.
- `src/server/composition.ts` — 3654 lines. `createDefaultAdapters` (380) picks every provider; `createApplication` (831) builds services and routes. AGENTS.md makes this the only place that selects providers.
- `src/server/db.ts` — pool, `initializeDatabase()` (threads, turns, messages, artifacts, approvals, preferences, permission rules, card offers and interactions, tool usage, turn events, feedback drafts, model call traces).
- `src/server/locks.ts` — `nod_locks` table and helpers.
- `src/server/transaction.ts` — `transaction`, `afterCommit`, `afterRollback`.
- `src/server/failure-log.ts` — failure logging used everywhere.
- `src/server/doctor.ts` — `pnpm doctor` self-check.

**Wiring order inside `createApplication`** (verified): `initializeDatabase()` 950, lanes `createLanes` 1008, runtime `createAgentRuntime` 1063, memory `createMemoryService` 1139, `createProcedureCurator` 1235, tasks `createTasks` 1342, vault `createVault` 1689, proactivity `createProactivity` 2289, `createVaultAccess` 2340, thread consumers `startThreadWorkers` 2408.

**Stores.** `nod_locks`, `private_objects` (see §5), plus the tables owned by each module in §14.

**Gaps.** `createApplication` is 3654 lines and holds ordering knowledge nothing tests directly. The `DEFERRED-WORK.md` env-rename item applies to every `NOD_*` name above.

---

## 2. HTTP API

**What it does.** One Fastify 5 app under `/api`, owner-scoped, with an access key for local use.

**Files**

- `src/server/app.ts` — `createApp` (304). Core routes: `/api/health`, `/api/desktop/status`, `/api/configuration`, `/api/state` (UI bootstrap), `/api/messages` (plus `/search`, `/around/:id`, `/:id/reaction`), `/api/conversation/reset`, `/api/conversation/restart-context`, `/api/interactions/:id/select`, `/api/thread/stop`, `/api/events` (SSE), `/api/uploads`, `/api/uploads/renew`, `/api/artifacts/:id`, `/api/artifacts/:id/metadata`, `/api/browser`, `/api/browser/screen`, `/api/browser-handoff` (plus `/stream`, `/frame-ack`, `/done`, `/save-login`, `/navigate`).
- `src/server/access.ts` — `registerLocalAccess` (32): owner key, the `/#access=` bootstrap, `/api/access`, and the exempt paths (webhooks, OAuth callbacks).
- `src/server/network.ts`, `src/shared/loopback.ts` — host, port and origin resolution, loopback rules.

**Route pattern.** Bigger modules build a service that returns `registerRoutes(app)`: `vault.ts:1149`, `schedules.ts:1410`, and the same shape in `ledger.ts`, `tasks.ts`, `models.ts`, `personal.ts`, `channels.ts`, `integrations.ts`, `discovered-connections.ts`, `computer-use.ts`, `live-transcription.ts`, `speech-settings.ts`, `account.ts`, `browser-neko.ts`, `browser-live.ts`, `feedback.ts`, `free-tier/gateway.ts`, `local-files.ts`, `onboarding-*.ts`, `payments.ts`, `permission-rules.ts`, `proactivity.ts`, `receptionist-demo.ts`, `schedule-ideas.ts`, `turn-traces.ts`, `triage.ts`, `activity-log.ts`, `audio-messages.ts`, `link-previews.ts`, `phone-offer.ts`, `privacy.ts`, `weather.ts`. Smaller modules export `registerX(app)`: `registerLocalAccess`, `registerPrivacyNotice`, `registerLinkOpened`, `registerWeather`, `registerBrowserLive`, `registerBrowserNeko`, `registerWorkAdmission`, `registerSpeechSettings`, `registerAudioMessages`, `registerAnalyticsRoutes`, `registerFreeTierGateway`, `registerPermissionRuleRoutes`, `registerReceptionistDemo`, `registerLiveTranscription`.

**Route families** (161 distinct `/api` paths, found by search). Chat side: the core list above. Then, by owning module: `models.ts` → `/api/models*`; `ledger.ts` → `/api/trust`, `/api/trust/entries*`, `/api/trust/limit`, `/api/usage/work`; `permission-rules.ts` → `/api/rules*`; `vault.ts` → `/api/vault*`; `vault-access.ts` → `/api/vault/activity`; `schedules.ts` → `/api/schedules*`, `/api/schedule-runs`; `schedule-ideas.ts` → `/api/schedules/ideas`; `tasks.ts` → `/api/tasks*`; `proactivity.ts` → `/api/prepared/:id`; `personal.ts` → `/api/memory*` (notes, export, import, archive, skills); `channels.ts` → `/api/channels`, `/api/webhooks/:provider`; `channel-settings.ts` → `/api/channel-settings*`; `integrations.ts` and `discovered-connections.ts` → `/api/apps*`; `computer-use.ts` → `/api/computer-use*`; `local-files.ts` → `/api/local-files/keep-out`; `speech-settings.ts` → `/api/speech*`; `live-transcription.ts` → `/api/transcription/*`; `onboarding-profile.ts` and `onboarding-suggestions.ts` → `/api/onboarding/*`; `account.ts` → `/api/account*`, `/api/session`; `feedback.ts` → `/api/feedback*`; `turn-traces.ts` → `/api/traces`, `/api/turns/:id/trace`; `free-tier/gateway.ts` → `/api/free-tier/status`; `payments.ts` → `/api/payment-requests/*`; `activity-log.ts` → `/api/trust/export`; `audio-messages.ts` → `POST /api/messages/audio`; `browser-neko.ts` → `/api/browser/neko*`; `browser-live.ts` → `/api/browser/live`; `phone-offer.ts` → `/api/phone-offer`; `triage.ts` → `/api/preferences`; `link-previews.ts` → `/api/link-preview/opened`; `weather.ts`, `privacy.ts`, `receptionist-demo.ts` own the rest. `work-admission.ts` registers no route: it adds an `onRequest` hook that refuses every request with 503 while the runtime prepares an update, and exempts `/api/events`.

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

**Flow (verified).** `enqueueTurn` inserts a `turns` row (`status='queued'`, `session_id`, `source`, `channel`, optional `start_after`) and calls `boss.send('thread-drain')`. The worker (`localConcurrency: 1`, `batchSize: 20`) calls `drainThread`, which runs `taskChecks`, then `claimTurns`: it locks the thread row, takes queued turns in `created_at` order while skipping any session that already has a running turn, and sets `status='running'`, `fence_token=fence_token+1`, `lease_expires_at`. `executeTurn` resolves the model through `workModel`, builds analytics properties, then calls `runTurn`. `drainNext` re-sends the drain so the next turn starts. `sweepExpiredTurns` fails turns whose lease expired; `reconcileQueuedTurns` re-sends drains after a restart. Two newer pieces sit in that flow: `statedRetryHoldMs` (`src/shared/model-quota.ts`) holds a turn up to `maxStatedHoldMs` (90 s) when a provider states when its allowance frees, and `rejectedToolName` (`src/shared/tool-rejection.ts`) lets `runTurn` declare a tool the provider named in a rejection and ask once more instead of failing the turn. `judgeReply` (`src/shared/action-claims.ts:94`) marks a reply that claims finished work while no tool call succeeded: the turn records it in `turns.unverified_claim` and the reply is left as written, not edited.

**Tables.** `threads` (one active per owner, unique partial index), `turns` (fence token, lease, session, source, channel, background, proactive, withdrawn, start_after, `unverified_claim`), `messages`, `turn_events`, `card_offers`, `card_interactions`, `pending_tool_calls`, `loop_events`, `model_usage`, `model_call_traces`.

**Gaps.** `thread.ts` mixes queueing, message persistence, failure text, restart recovery and reactions in one file. Failure classification is spread across `transientProviderFailure`, `failureParts`/`failureText`, `hostFailure`, `errorType` and `failAtLimit` with no single table of outcomes. The one-bounded-retry rule lives only in `retriesTransientFailure` (148).

---

## 4. Prompt assembly and its fixed parts

**What it does.** Builds the system prompt and the per-request body. The fixed text is a literal array in code, so it changes only by editing `prompt.ts`.

**Files**

- `src/runtime/prompt.ts` — `systemPrompt(workspace, skills, task, background, compact)` (38); `requestMemoryBudget = 2500`; `prepareSentMemory` / `forgetSentMemory` (dedupe of memory already sent in the session); `compactMemory` (1024); `memoryForPrompt`.
- `src/runtime/skill-sections.ts` — skill list sections.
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

**Gaps.** One object with a 256 KB ceiling, and only two retries on a conflicting write. Curator instruction text is long and inline in `memory-recall.ts` and `procedure-curator.ts`, and nothing pins it. `unverified`: how often the curator runs per turn and its cost ceiling.

---

## 6. Tool registry and tool search

**What it does.** Declares the agent's tools, exposes connected MCP tools as deferred namespaces, and keeps the declared set small by loading tools on demand.

**Files**

- `src/runtime/tools.ts` — 2082 lines. `toolDefinitions` (443): `flights`, `skills`, `send_message`, `read_source`, `proactive_issue`, `delegate`, `ask_user`, `react_to_message`, `browser`, `browser_run`, `sign_in`, `pay`, `apps`, `files`, `computer`, `manage_apps`, `memory`, `mute`, `task`, `share_file`, `create_audio`, plus `self_improve`, `project_memory`, `code_graph`, `delegate_code`, `delegate_land` and `unavailableFilesTool`. Also `connectedTools` (1171), which turns MCP server tools into deferred tools carrying a namespace and a guide; `nodTools` (1208), which builds the live tool objects; `mcpNamespaces` (1130), `mcpToolNames` (1156), `alwaysTaskTools = ['ask_user','send_message','share_file','task']` (1141), `taskToolAllowed` (1143), `memoryActions` (55), `nodActions` (66), `selfImproveActions` (961), `normalizePresentationInput` (276).
- `src/shared/tool-classification.ts` — per-tool flags: `network`, `web`, `delimited`, `browser`.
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

The procedural half of the tool surface: 94 guides under `src/runtime/skills/<name>/SKILL.md` (2254 lines total), from `browser-qa` and `code-review` to `shopping`, `restaurant-booking`, `ecommerce-operations`, `travel` and `mute`. Each has frontmatter `name` and `description` and may link references inside its own folder (for example `src/runtime/skills/shopping/SKILL.md` links `references/after-purchase.md`).

- `src/providers/pi/skills.ts` — `createSkillLibrary(directory, excluded)`: reads every skill directory, refuses a file outside its folder or a non-Markdown file, loads through `loadSkills` from `@earendil-works/pi-coding-agent`, and throws on duplicate names or a second root that shadows a core skill.
- `src/runtime/prompt.ts` — lists `coreSkills` (`connected-apps`, `schedules-and-watches`, `artifacts`, `video-links`) always and tells the agent to call `skills list` and `skills read` for the rest.
- `src/runtime/tools.ts:476` — the `skills` tool (`list`, `read`, and `save`/`patch` for learned skills).
- `src/server/learned-skills.ts` — learned skills written at runtime, kept in owner memory rather than in this folder.
- `src/providers/docker/workspace-scripts.txt` — the 30 scripts the guides tell the agent to run by absolute path, and the only ones the workspace image installs; `scripts/check-guide-scripts.mjs` (part of `pnpm lint`) fails when a guide names a script the image does not ship or the list carries one no guide uses. It reports `30 scripts, 94 guides, in step`.

**Gaps.** Script references are now checked; the prose is not. A guide can still describe behaviour the tool no longer has, and `check-capabilities.mjs` validates capability declarations, not the guides' claims.

---

## 7. Model providers, routing and the free tier

**What it does.** Turns the owner's model connections plus a free provider chain into one agent, with fallbacks and per-provider quota learning.

**Files**

- `src/providers/pi/` — 18 files, 6648 lines. `index.ts` (1671) `createPiAgent` (498) builds the session, tool loadout, guidelines and retries; `models.ts` (1566) the model catalog and connection resolution; `memory-curator.ts` (493); `fallback.ts` (326); `compression.ts` (161); `sandbox.ts` (325); `traces.ts` (416); `usage.ts`, `checkpoint.ts`, `context.ts`, `context-output.ts`, `skills.ts`, `audio*.ts`, `bash-timeout.ts`.
- `src/server/models.ts` — 1966 lines. `createModelService` (324), input schemas (`modelSelectionInput`, `modelRouteInput`, `modelBackupsInput`), key and endpoint handling; routes `/api/models*` (connections, keys, endpoints, oauth, routes, selection, backups, training acknowledgement).
- `src/server/model-store.ts` — `createDatabaseModelStore` (45); tables `model_connections`, `model_settings`.
- `src/shared/model-defaults.ts`, `src/shared/models.ts`, `src/shared/model-quota.ts`, `src/shared/model-keys.ts`, `src/shared/tier-routing.ts`, `src/shared/provider-limits.ts` — defaults (`agentModels`, `memoryModels`), pricing, quota and tier rules.
- `src/server/free-tier/providers.ts` — `freeTierChain`: `freellmapi` (optional sidecar, model `auto`), `gemini` (`gemini-2.5-flash`, `optIn: true`, `trainsOnPrompts: true`), `groq` (`openai/gpt-oss-120b`, 30 RPM and 1000 RPD), `pollinations` (keyless), `ollama`.
- `src/server/free-tier/router.ts` — 422 lines. Cooldowns: `AUTH_COOLDOWN_MS` 15 min, `RETIRED_MS` 24 h, `FAILURE_COOLDOWN_MS` 30 s, `TIMEOUT_COOLDOWN_MS` 60 s, `QUOTA_COOLDOWN_MS` 60 s, `BILLING_COOLDOWN_MS` 6 h; `FailureReason = quota | auth | billing | server | network | retired`; per-key state.
- `src/server/free-tier/gateway.ts` — 456 lines. `registerFreeTierGateway` (160), `ATTEMPT_TIMEOUT_MS` 8000, `PROBE_INTERVAL_MS` 15 min, `REQUEST_SIZE_LIMIT` 15500, `oversizedRequest`, `sanitizeAnswer`, `/api/free-tier/status`.
- `src/server/free-tier/state-store.ts` — memory and Postgres stores; tables `free_tier_usage`, `free_tier_probe`, `free_tier_state`.
- `src/server/free-tier/fallback.ts` — `silentFallbackModels`.
- `src/shared/model-quota.ts` — `modelFailureReason`, `modelFailureAdvice`, `statedRetryWindowMs` (reads a provider's stated retry window from its own text) and `maxStatedHoldMs = 90_000`.
- `src/shared/free-tier.ts` — the compact tool schema used on the free route.
- `src/providers/openai/`, `src/providers/openrouter/` — compatible endpoints. `src/providers/composio/` — connected apps. `src/providers/chat-sdk/` — Telegram and WhatsApp transport. One adapter each: `n8n`, `public-web`, `filesystem`, `environment`, `desktop`, `discovered`, `typescript`, `coding-cli`, `docker`, `agent-browser`, `container-browser`, `keychain`, `local-voice`, `local-tts`, `elevenlabs`, `telephony`, `otlp`, `posthog`. Shared helpers: `google-flights.ts`, `app-files.ts`, `raster-image.ts`, `process.ts`, `command-process.ts`, `child-script.ts`, `model-error.ts`, `attribution.ts`.

**Gaps.** The free chain's quota numbers are documented estimates (`docs/free-tier-measurements.md`); the router learns real ceilings only from observed 429s. GitHub Models was dropped from the chain because GitHub retired its inference API on 2026-07-30 (comment in `providers.ts`). Gemini is opt-in because unpaid Gemini may train on prompts. `package.json` overrides `@huggingface/transformers>onnxruntime-node` to `stubs/empty-onnx-runtime`, so the Node ONNX runtime is a stub. `unverified`: which providers are reachable in desktop mode only.

---

## 8. Container browser and computer use

**What it does.** Runs Chromium in its own container, drives it from the server over a socket, streams a live view, and hands the page to the owner when a step needs them.

**Files**

- `compose.yaml` — services `postgres`, `browser` (from `Dockerfile.browser`), `workspace` and `workspace-network` (from `Dockerfile.workspace`), and optional `freellmapi` behind a profile.
- `Dockerfile.browser` — bundles the bridge and worker with esbuild, installs Chromium, Xvfb, xdotool, ffmpeg and fonts, runs `node /app/worker.mjs` as `node`; `/data` is the only writable volume.
- `src/providers/container-browser/` — 1993 lines. `protocol.ts` (361): typed request and response union, `browserSocketPath = '/data/control.sock'`, caps of 17 MB per response, 12 MB per image and 4 MB per transfer, and the credential and card inputs. `client.ts` (965) `createBridgeComputer` (54). `worker.ts` (502) `startContainerBrowserWorker`. `bridge.ts` (94) `runBrowserBridge`. `index.ts` (53) `createContainerBrowserComputer`, which spawns `docker exec -i --user node nod-browser node /app/bridge.mjs`. Also `config.ts`, `chromium.sh`, `xvfb.sh`.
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

**Gaps.** In `compose.yaml` the browser service is `read_only`, `cap_drop: [ALL]`, `mem_limit: ${NOD_BROWSER_MEMORY:-1536m}`, `cpus: ${NOD_BROWSER_CPUS:-6}` and `shm_size: 1g`, and the workspace service carries `mem_limit: ${NOD_WORKSPACE_MEMORY:-2048m}`. `pnpm start` replaces both ceilings with an eighth of the memory the Docker daemon reports (`scripts/host-limits.ts`: 1 GB on an 8 GB daemon, 2 GB on 16 GB, never above the 8g default), which is what makes `containerBrowserOptions` see a container under 2 GiB on a small host and cap live sessions there; a direct `docker compose up` gets 1536m for the browser, which is under 2 GiB, so the session cap is on by default there too, and a bigger machine raises the variable. A heavy page fails inside the container with no server-side signal beyond a bridge timeout. Idle eviction means a session can be gone between two steps, and the recovery is a restart rather than a resumed page. `deployment/neko/` is a separate live-view path; its relationship to `browser-neko.ts` is `unverified`.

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
- `src/providers/keychain/key-store.ts` — `CredentialKeyStore` (macOS Keychain, or `NOD_VAULT_KEY`).
- `src/providers/container-browser/protocol.ts:94,123` — `browserCredentialInput` and `browserCardInput`, the only path a secret takes into a page.
- `src/web/pages/vault.tsx`, `src/web/components/vault-*.tsx` — the vault UI.

**Contract** (verified in code and in AGENTS.md). No tool returns a stored secret: the model asks for a fill and the browser container receives the value directly. Card numbers never enter a prompt.

**Gaps.** The key comes from `NOD_VAULT_KEY` or the Keychain, and `checkedKeyStore` verifies it against `vault_key_check`, so a lost key means unreadable entries and there is no re-key path in this code. `unverified`: import paths beyond `/api/vault/import`.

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

---

## 11. Desktop app

**What it does.** Electron shell that runs the same server locally with its own Postgres, tray, notifications and updates, and is the only path to local files and computer use.

**Files**

- `desktop/package.json` — `main: main/main.mjs`, Electron 44, `agent-desktop` for computer use, `@electron/packager`, `@electron/fuses`.
- `desktop/main/main.mjs` — the Electron main process.
- `desktop/main/` — 27 files: `lifecycle.mjs`, `settings.mjs`, `notifications.mjs`, tray assets, `updates.mjs`, `windows-update.mjs`, `flatpak-update.mjs`, `login-item.mjs`, `system-awake.mjs`, `system-certificates.mjs`, `computer-helper.mjs`, `computer-overlay.mjs`, `artifact-files.mjs`, `artifact-file-handlers.mjs`, `downloads.mjs`, `session-bus.mjs`, `chat-read-cursors.mjs`, `app-links.mjs`, `app-preferences.mjs`, `analytics.mjs`, `feedback-client.mjs`, `feedback.mjs`, `engine.mjs`, `chromium-fetch.mjs`, `mac-encryption.mjs`.
- `desktop/runtime/index.mjs` — prepares and spawns the runtime: asset download and verify, Postgres binaries, data directory, guest configuration. A low-memory tier for hosts at or under 8 GB shrinks the private computer to 2560 MiB, its tmpfs to 256m and its guest memory to 1g, and has its own failure text when compressed memory cannot start.
- `desktop/runtime/database.mjs`, `guest-config.mjs`, `assets.mjs`, `windows.mjs`, `windows-guest.py`, `protect-profile.ps1`, `Dockerfile.windows`, `wsl-docker_windows.go` — database moves, sandboxed guest config, assets, Windows and WSL paths.
- `desktop/preload/index.cjs`, `desktop/preload/engine.cjs` — the preload bridge.
- `desktop/ui/index.html`, `setup.tsx`, `feedback.tsx` — setup and feedback windows.
- `desktop/scripts/` — `build-app.mjs`, `build-ui.mjs`, `build-linux.mjs`, `build-windows.mjs`, `prepare-runtime.mjs`, `prepare-windows-runtime.mjs`, `patch-osx-sign.mjs`, `postgres-binaries.mjs`, `runtime-inputs.mjs`.
- `desktop/flatpak/`, `desktop/rpm/`, `desktop/release.json`, `desktop/CHANGELOG.md` — packaging and release metadata.
- `desktop/test/` — runtime assets, notifications, settings, Linux release and repo.
- `src/ports/desktop.ts`, `src/providers/desktop.ts` — the server-side port and adapter.
- `src/shared/desktop-startup.ts` — startup state shared with the UI.

**Wiring** (verified). `src/server/index.ts` reads `NOD_DESKTOP` through `config.ts`, which validates the loopback host, an absolute data root and a 43+ character `NOD_DESKTOP_AUTH_TOKEN`. The server receives its environment from the parent over `parentPort` (`nod-runtime`) and posts `nod-ready` with the listening port. `src/server/computer-readiness.ts` reports readiness, and `/api/desktop/status` exposes it.

**Gaps.** `DEFERRED-WORK.md`: there is no published desktop build and no signing identity of this project's own. The release guide it names, `docs/src/content/docs/contribute/desktop-releases.mdx`, is not in the repository, and `AGENTS.md:21` and `desktop/README.md:7` link to the same missing file (checked with `git ls-files`); the release tooling that does exist is `deployment/n8n/desktop-releases.mjs` and `.github/scripts/desktop-release*.mjs`. Product strings still say Nod (`productName: "Nod"`, `nod://open`, `dev.nod.vault`).

---

## 12. Web UI

**What it does.** One React 19 single-page app that talks only to `/api`, with a sidebar shell, lazy pages, and a versioned onboarding flow.

**Files**

- `src/web/main.tsx`, `src/web/app.tsx` — entry and shell. The route switch runs on `path`: `/` Chat, `/apps`, `/browser`, `/channels`, `/memory`, `/templates`, `/tasks` (Scheduled), `/usage`, `/vault`, `/onboarding`, prepared-work pages by id, settings through `isSettingsPage` and `settingsSections` in `src/web/components/account-settings.tsx`, else "This page isn't here." The command palette combines navigation, `featureList` and task templates.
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

---

## 13. Surrounding subsystems

**Apps and integrations.** `src/apps/` holds one folder per app (`api-anything`, `context7`, `designlang`, `github`, `linear`, `n8n`, `notion`, `parallel-search`, `qontext`) and contains no code: 33 JSON manifests (`plugin.json`, `mcp.json`, `io.n8n.nod/app.json`, `io.n8n.nod/contract.json`) plus icons and 3 Markdown notes, validated by `scripts/check-apps.ts` and `scripts/check-capabilities.mjs` and executed by the server and Composio. Server side: `src/server/integrations.ts` (3112 lines; `app_connections`, `app_setup_links`, `app_setup_completions`, `integration_events`), `app-catalog.ts`, `app-access.ts`, `app-reads.ts`, `app-requests.ts`, `integration-files.ts`, `integration-result.ts`, `integration-identity.ts` (`integration_identities`), `discovered-connections.ts` (1974 lines; `discovered_connections`, `discovered_connection_proposals`), `integration-browser.ts`, `integration-browser-hosted.ts`. `src/providers/composio/` executes connected tools.

**Trust and approvals.** `src/server/trust.ts` (502) is the single check every action goes through. It reads `trust-basis.ts` (272, `evaluateTrustBasis` and valid sources), `owner-instructions.ts` (381, saved and scheduled instruction revisions), `trust-review.ts`, `permission-rules.ts` (166, table `permission_rules`, `/api/rules*`), `approvals.ts` (1275, table `approvals`), `gates.ts` (252, `GateRefusal` and `honestyGate`), `trust-dimensions.ts`, `trust-facts.ts`, and the `trust-jev*.ts` justified-effect variants. Money: `ledger.ts` (`model_usage`, `app_actions`, `spending_limits`, `preparation_reservations`, `/api/trust*`, `/api/usage/work`), `payments.ts` (`vault_payments`), `approval-targets.ts`, `action-presentation.ts`. Shared shapes live in `src/shared/trust.ts`, `trust-gate.ts` and `permission-rules.ts`.

**Channels.** `src/server/channels.ts` (2206 lines; `channel_inbox`, `channel_outbox`, `/api/channels`, `/api/webhooks/:provider`), `channel-settings.ts` (764, `channel_settings`, `/api/channel-settings*`), `channel-session.ts` (`channel_sessions`, `channel_session_keys`), `channel-text.ts`, `channel-media.ts`, the `chat-sdk` provider (`channel_poll_offsets`), the `telephony` provider, `voice-call.ts`, `voice-call-service.ts`, `receptionist.ts`, `phone-offer.ts`.

**Artifacts and files.** `src/server/artifacts.ts` (475, `artifacts` table, `/api/artifacts/:id`), `object-storage.ts` (`private_objects`), the `share_file` tool, `src/shared/files.ts`, the `attachment-*` components.

**Code graph.** `src/server/code-graph.ts` (934) builds the `code_graph_*` tables; `code-graph-tool.ts` exposes the `code_graph` tool; `code-map.ts` ranks files by importer count and exported symbols inside a token budget. Documentation: `docs/src/content/docs/how-it-works/code-graph.md`.

**Self-improvement.** `src/server/self-improvement.ts` (290; `self_build_briefs`, `self_evaluations`, `self_updates`), `self-review.ts`, `fix-loop/signature.ts`, `src/runtime/typed-check.ts`, `src/runtime/landed-check.ts`.

**Fork and upstream.** `docs/upstream-sync.md` is the ledger of what this fork took from `n8n-io/nod`, what it left and why, so nobody re-reads the same upstream commit twice. `scripts/upstream-sync.sh` prints how far behind the fork is; the ledger's last count (upstream main `0355691a`, 2026-12-07) was 210 commits behind and 650 ahead from a merge base at `4178ac0f`, with 265 of the 387 touched files also changed here, which is why the ledger takes commits rather than merging upstream.

**Analytics, traces and privacy.** `analytics.ts` (504), `analytics-events.ts` (582), `analytics-settings.ts`, `analytics-connections.ts`, `conversation-analytics.ts`, `task-classification.ts` (`analytics_task_categories`), `traces.ts`, `turn-traces.ts` (`model_call_traces`, `/api/traces`), `redaction.ts` (324), `redaction-spans.ts`, `privacy.ts`, `keep-out.ts`, `unrestricted.ts` (`NOD_UNRESTRICTED`), and the `posthog` and `otlp` providers.

---

## 14. Database table index

Every table is created by `CREATE TABLE IF NOT EXISTS` in the module that owns it. There is no migration directory, so the schema is the union of those statements.

| Table                                                                                                                                                                                                                  | Owner                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `threads`, `turns`, `messages`, `turn_events`, `artifacts`, `approvals`, `card_offers`, `card_interactions`, `permission_rules`, `preferences`, `tool_usage`, `audio_messages`, `feedback_drafts`, `model_call_traces` | `src/server/db.ts`                     |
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

1. Rename the `NOD_*` env names (109 in `.env.example`), the `dev.nod.vault` Keychain item, the `nod-local-workspace` and `nod-browser` containers, `nod://open`, the `nod-v*` tags and `nod.n8n.io`. Needs its own migration path.
2. Desktop releases and signing: no published build, no signing identity of this project's own.
3. `deployment/n8n/install.sh` (line 7: `releases='https://github.com/n8n-io/nod/releases'`) and `install.ps1` still install the upstream build and pin n8n's certificate.

**Structural gaps found while reading**

- `docs/src/content/docs/contribute/desktop-releases.mdx` is linked from `AGENTS.md:21`, `DEFERRED-WORK.md:13` and `desktop/README.md:7` but is not in the repository. All three links sit outside the Astro content tree, so the docs site build (which fails on a broken link) probably does not catch them; `unverified` whether any check does.
- No migrations: the schema is inline `CREATE TABLE IF NOT EXISTS` plus `ALTER TABLE ... IF NOT EXISTS` across about 30 modules, so a table's history lives only in git.
- `composition.ts` (3654 lines) and `thread.ts` (3626 lines) carry ordering and failure knowledge that no test names.
- The `docs/` site still describes upstream (`nod.n8n.io`, `n8n-io/nod`) while the product strings in code say Nod and the repository is called Mute.
- `tests/` is flat, 245 files, with no mapping from subsystem to test file.

**Not verified in this pass** (do not treat as true): proactivity thresholds and how often `proactivity.ts` interrupts; `deployment/neko/` versus `browser-neko.ts`; which providers are desktop only; the curator's per-turn cost; anything in `src/server/integrations.ts` beyond its routes and tables; the full body of `channels.ts`; every weight figure in §16 that is listed there as not measured.

## 16. Weight

What each subsystem costs to carry. Measured at `3f6d77fe` (2026-12-08), Node 22, no `node_modules`; the numbers below are source weight and dependency shape, not runtime cost.

**Totals** (`node scripts/code-stats.mjs . --json`, 2026-12-08 at `3f6d77fe`): 2109 files, 544,936 lines. TypeScript 1387 files and 402,845 lines; JavaScript 176 and 54,287; CSS 83 and 26,405; Markdown 258 and 19,865. Since the first pass at `af4ef33`: +21 files and +2,992 lines.

| Area            | Files | Lines  | External packages imported |
| --------------- | ----- | ------ | -------------------------- |
| `src/server`    | 172   | 61,728 | 32                         |
| `src/web`       | 217   | 60,435 | 41                         |
| `src/providers` | 98    | 27,739 | 42                         |
| `src/runtime`   | 13    | 6,279  | 16                         |
| `src/shared`    | 125   | 11,312 | 7                          |
| `src/ports`     | 34    | 2,291  | 2                          |
| `desktop`       | 64    | 39,635 | 40                         |
| `evals`         | 502   | 80,483 | 30                         |
| `src/apps`      | 0     | 0      | 0 (33 JSON manifests)      |

The per-area rows are the `b926298` pass, counted over code files only; the totals above are today's at `3f6d77fe`.

**Heaviest files.** `composition.ts` 3,654, `thread.ts` 3,642, `integrations.ts` 3,137, `index.ts` 2,220, `channels.ts` 2,207, `tools.ts` 2,082, `discovered-connections.ts` 1,974, `models.ts` 1,966, `proactivity.ts` 1,708, `ledger.ts` 1,600, `schedules.ts` 1,480, `vault.ts` 1,312.

**Dependencies.** `node scripts/dep-audit.mjs --root .` reports `dependencies=50` against a budget of 60, with five heavy packages that must stay dynamic: `@whiskeysockets/baileys`, `agent-browser`, `typescript`, `@huggingface/transformers`, `onnxruntime-web`. `node scripts/lazy-load-check.mjs --root .` passes (659 files scanned, those five must stay dynamic). `perf-budgets.json` sets `depCount 60`, `depSizeMB 1800`, `serverLoadMs 15000`, `webDistMB 15`.

**Container ceilings.** `compose.yaml` defaults `nod-browser` to `mem_limit: ${NOD_BROWSER_MEMORY:-1536m}` and `nod-workspace` to `${NOD_WORKSPACE_MEMORY:-2048m}`, sized for a machine of 8 GB or less, with `cpus` 6 and 4 and `shm_size` 1g for the browser. `deployment/self-host/compose.yaml` sets its own defaults instead: server 2g, browser 3g, workspace 2g. The difference is deliberate, not drift: the local stack is sized for a developer machine of 8 GB or less, and its 1.5 GB browser ceiling is what turns the two-session mode on, while the self-hosted stack keeps 3 GB for a server the operator chose and the session cap stays off there. Nobody's hosting ceiling is lowered for them. `pnpm start` lowers each ceiling to an eighth of the daemon's memory through `scripts/host-limits.ts`, never raising it above 8g: 1 GB on an 8 GB daemon, 2 GB on 16 GB, 4 GB on 32 GB. The desktop low-memory tier (`desktop/runtime/index.mjs`) shrinks the private computer to 2560 MiB on hosts at or under 8 GB.

**What loads on first paint.** `src/web/main.tsx` statically imports the app shell, theme, focus and session setup and four stylesheets. `src/web/app.tsx` has 35 static imports and 12 lazy pages; `./pages/chat` is eager, so the chat surface is in the first chunk.

**Not measured yet, and the command for each.** Install size: `pnpm install --frozen-lockfile` then `node scripts/dep-audit.mjs --root .` (size check is skipped without `node_modules`). Web bundle: `pnpm run build`, then compare `dist/web` with `webDistMB`. Server module load and cold start: `node scripts/perf-report.mjs --runs 3` and `node scripts/bench-startup.mjs --runs 5 -- node scripts/start.mjs --production`. Memory: the repository has no instrument for it, so resident memory per process is `unverified` until someone measures it with `ps` or `/proc` on a running stack. Turn load under background work: `node scripts/turn-load.mjs` answers how long the owner waits for their own message while four background turns run, and how many turns fail on the provider's allowance; it needs a running server, so its numbers are `unverified` too.

## 17. What others do differently

Only where it touches a subsystem above. Each entry says what that project does, and where Mute stands, so a change can be judged against a working alternative rather than an opinion.

- **Tool search (§6).** Anthropic's hosted tool search marks definitions `defer_loading: true`, keeps one tool non-deferred, and returns matches as `tool_reference` blocks the API expands. Its docs put a five-server setup at about 55k tokens of definitions, claim over 85% saved by loading 3–5 tools, and say selection accuracy degrades past 30–50 tools. Mute reaches the same shape with its own search extension over the declared loadout, and goes further by returning a namespace's guide the first time a tool from it loads. <https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool>
- **Free-tier routing (§7).** LiteLLM separates retry, fallback and cooldown by scope, and moves a request to another deployment when one is over its daily limit; an open issue asks for cooldown TTL to tell a 429 rate limit from exhausted quota. Mute already separates failure reasons with different cooldowns (auth 15 min, billing 6 h, retired 24 h), which is the distinction that issue asks for. <https://docs.litellm.ai/docs/router/learn/reliability> and <https://github.com/BerriAI/litellm/issues/27470>
- **Queue and worker design (§3).** pg-boss and Graphile Worker both give a named queue a concurrency of 1 plus retry and dead-letter policy, and the common guidance is to enqueue in the same transaction as the write and keep handlers idempotent. Mute sends its drain job in the transaction and adds a per-turn fence token and lease on top, but idempotency lives in `pending_tool_calls` rather than in the job itself. <https://pgboss.io/api/queues> and <https://worker.graphile.org/docs/techniques>
- **Memory (§5).** Letta keeps always-visible core blocks in context with archival memory outside it; mem0 extracts in one pass and searches before the next request. Mute splits the same way (a rendered index in the prompt, selection by the curator) but stores everything in one 256 KB JSON object, so there is no per-note history and no partial read. <https://docs.letta.com/v1-sdk/memory/context-hierarchy/index.md> and <https://docs.mem0.ai/core-concepts/how-it-works>
- **Container browser (§8).** Steel Browser runs one Chrome behind a REST API in a single Apache-2.0 Docker image; Mute uses a Unix-socket bridge into a read-only container, namespaced per data root, with sessions as tabs in that one browser. A REST surface would make the browser reachable from more than the server, which is a security decision, not a convenience one. <https://steel.dev/docs/self-hosting/steel-browser>
- **Agent loop and event stream (§3).** OpenHands separates an agent abstraction, an event stream that records every step, and a Docker runtime for execution. Mute has the same three pieces in another shape: turns in `thread.ts`, `turn_events` plus `/api/turns/:id/trace`, and a container per task. The difference worth knowing is that OpenHands' event stream is the resumable state, while Mute's trace is written for audit and the resumable state is the `turns` row. <https://arxiv.org/html/2407.16741v3>
- **Code-driven browser control (§6, §8).** browser-use gives the model a persistent Python REPL against raw CDP; Mute's `browser_run` gives it a JavaScript snippet against a wrapped `page` object with a 20-action and 30-second ceiling. Theirs is open-ended code, ours is bounded by design, which is why the tool list stays small. <https://github.com/browser-use/browser-use>
- **Sandbox isolation (§8).** E2B's four requirements for running generated code are its own kernel, one session, no secrets, and allowlisted egress. Mute's `compose.yaml` already drops all capabilities, sets `no-new-privileges` and puts egress behind a separate `workspace-network` sidecar holding `NET_ADMIN`; `src/shared/env-allowlist.ts` keeps only allowlisted names and reports dropped secret-looking ones. <https://e2b.dev/resources/run-ai-generated-code-safely>

## 18. What Mute already has, against ten named products

Read from the code, not from `package.json`. "Nearest" is what exists in another name, so nothing gets proposed twice.

| Item                                                                                       | Has it                                 | Files that prove it                                                                                                                                                       | What is missing, or the nearest thing                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. OpenHands-style agent loop with a per-task sandbox, a browser and a step log            | Partial                                | `src/server/thread.ts`, `src/providers/docker/task-containers.ts`, `src/shared/container-per-task.ts`, `src/server/turn-traces.ts`, `src/web/components/trace-drawer.tsx` | The loop, a container per task (own network mode, read-only root, mounts, seconds limit) and a step log all exist. The browser is one per data root, not per task, and the trace is an audit record, not a resumable event stream.                                                                                                                                                                                                                                                   |
| 2. browser-use, or code-driven browser control                                             | Yes                                    | `src/runtime/tools.ts:652` (`browser_run`), `src/runtime/browser-run.ts`, `src/providers/agent-browser/devtools.ts`                                                       | Nothing structural. A snippet gets 20 actions, 30 s and 40k characters of output, and committing actions still pass the trust check.                                                                                                                                                                                                                                                                                                                                                 |
| 3. Playwright as the browser layer, and how many browsers at once                          | No                                     | `src/providers/agent-browser/daemon-contract.ts`, `src/providers/container-browser/index.ts:29`, `src/server/lanes.ts:34`                                                 | No Playwright dependency or import anywhere. The layer is the `agent-browser` binary over its own DevTools client. One Chromium per data root in the `nod-browser` container, sessions are tabs in it, and browser actions are capped at 2 at a time by the browser lane (`NOD_LANE_BROWSER_SLOTS`, default 2, `src/server/lanes.ts:34`). Inside it the driver evicts idle sessions after 5 minutes, and on a host with under 2 GB it caps live sessions at 2 and evicts after 15 s. |
| 4. LiteLLM-style retry, fallback and cooldown                                              | Yes                                    | `src/server/free-tier/router.ts`, `src/server/free-tier/gateway.ts`, `src/providers/pi/fallback.ts`, `src/providers/pi/index.ts`                                          | No price or latency balancing and no per-key daily counters; cooldowns are learned from observed 429s and split by failure reason.                                                                                                                                                                                                                                                                                                                                                   |
| 5. pg-boss or an equivalent durable queue in Postgres, as opposed to in-process lane slots | Yes                                    | `src/server/thread.ts:175` (`boss`), queue `thread-drain` (107), `src/server/schedules.ts` (pg-boss scheduler), `src/server/procedure-curator.ts`                         | Both exist and both are in Postgres: pg-boss runs the work, `lane_slots` rows cap concurrency. Nothing queue-like is held in process memory.                                                                                                                                                                                                                                                                                                                                         |
| 6. Steel Browser or E2B, or our own equivalent for a browser and a sandbox per agent       | Partial                                | `src/providers/container-browser/`, `Dockerfile.browser`, `src/providers/docker/task-containers.ts`, `compose.yaml`                                                       | Our own browser container and a per-task workspace container exist, hardened (all capabilities dropped, no-new-privileges, egress behind a sidecar). Isolation is container level, not a microVM, and the browser is not per task.                                                                                                                                                                                                                                                   |
| 7. Medusa or any storefront code                                                           | No                                     | None. Nearest: `src/runtime/tools.ts:684` (`pay`), `src/server/payments.ts`, `src/shared/browser-errors.ts`, `src/runtime/skills/shopping/SKILL.md`                       | No catalog, cart, order or payment-processing code. Shopping runs in the owner's browser with `pay` and a vault card, guided by the `shopping` and `ecommerce-operations` skills.                                                                                                                                                                                                                                                                                                    |
| 8. Cal.com or any booking code                                                             | No                                     | None. Nearest: `src/server/schedules.ts` (owner's own runs), `src/shared/presentation.ts:425` (booking cards), `src/runtime/skills/restaurant-booking`                    | No availability engine, slot search or hold; a reminder can only be a schedule. Booking sites are driven in the browser and shown as cards.                                                                                                                                                                                                                                                                                                                                          |
| 9. Ghost or any publishing and newsletter code                                             | No                                     | None. Nearest: `src/runtime/skills/writing-and-content`, `src/server/feedback.ts` (email delivery), `docs/` (Astro site)                                                  | No content model, subscriber list or send pipeline.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 10. CloakBrowser, stealth or fingerprint-patched browser, or any anti-bot handling         | No stealth; detection and handoff only | `src/runtime/landed-check.ts` (challenge/login URL detection), `src/server/browser-neko.ts`, `/api/browser-handoff/*` in `src/server/app.ts`                              | No fingerprint spoofing, proxy rotation or captcha solving. A challenge or sign-in page is detected and the real page is handed to the owner to finish.                                                                                                                                                                                                                                                                                                                              |

**How to re-check this map.** `git log --oneline --stat af4ef33..main` for what moved; `rg -o "CREATE TABLE IF NOT EXISTS [a-z_]+" src` for the table set; `rg -n "^export function register" src/server` plus the `registerRoutes` pattern for route owners; `rg -n "defineTool" src/runtime/tools.ts` for the tool set.

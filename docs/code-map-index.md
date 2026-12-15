# Code map index

Where to look first, and what to read next. This is the part of `docs/code-map.md` that fits in one request; a section of that map is the part that answers a question.

Measured 2026-12-15: the whole map is 32,299 tokens by Groq's own counter, four times the 8,000-token window a free-tier request has. So the rule is: this index plus one section, never the whole map.

How to use it: find the area, open the section it names, read only that. If two areas could own the question, read the smaller section first. The map cites the code it was read from, so the section is the evidence and this file is the signpost.

| Area | What it does | Files that carry it | Section |
|---|---|---|---|
| Boot and composition | Starts one Fastify process, initialises the database, builds every adapter, wires services, then serves... | `scripts/start.mjs`, `src/server/index.ts`, `src/server/config.ts` | §1 |
| HTTP API | One Fastify 5 app under `/api`, owner-scoped, with an access key for local use. | `src/server/app.ts`, `src/server/access.ts`, `src/server/network.ts` | §2 |
| Runtime turn loop | Serialises work per thread: a turn is queued, claimed under a lease with a monotonic fence, executed by... | `src/server/thread.ts`, `src/runtime/index.ts`, `src/runtime/turn.ts` | §3 |
| Prompt assembly and its fixed parts | Builds the system prompt and the per-request body. The fixed text is a literal array in code, so it... | `src/shared/prompt-profile.ts`, `src/providers/pi/index.ts`, `src/shared/trim-notice.ts` | §4 |
| Memory and the curator | Keeps one owner memory tree (facts and skills by area), learns only from owner messages, and selects the... | `src/server/memory.ts`, `src/server/memory-tree.ts`, `src/server/memory-ops.ts` | §5 |
| Tool registry and tool search | Declares the agent's tools, exposes connected MCP tools as deferred namespaces, and keeps the declared set... | `src/runtime/tools.ts`, `src/shared/tool-classification.ts`, `src/shared/tool-paths.ts` | §6 |
| Model providers, routing and the free tier | Turns the owner's model connections plus a free provider chain into one agent, with fallbacks and... | `src/providers/pi`, `src/server/models.ts`, `src/server/model-store.ts` | §7 |
| Container browser and computer use | Runs Chromium in its own container, drives it from the server over a socket, streams a live view, and... | `src/providers/container-browser`, `src/providers/agent-browser`, `src/providers/container-browser/config.ts` | §8 |
| Vault | Stores site logins, cards and personal data sealed at rest, fills them into the browser without returning... | `src/server/vault.ts`, `src/server/vault-crypto.ts`, `src/server/vault-access.ts` | §9 |
| Schedules and background work | Fires owner-authored schedules as turns, runs saved tasks, decides whether a change is worth interrupting... | `src/server/schedules.ts`, `src/server/proactivity.ts`, `src/server/tasks.ts` | §10 |
| Desktop app | Electron shell that runs the same server locally with its own Postgres, tray, notifications and updates,... | `desktop/package.json`, `desktop/main/main.mjs`, `desktop/main` | §11 |
| Web UI | One React 19 single-page app that talks only to `/api`, with a sidebar shell, lazy pages, and a versioned... | `src/web/main.tsx`, `src/web/app.tsx`, `src/web/components/account-settings.tsx` | §12 |
| Surrounding subsystems | Connected apps and the checks that guard them. | `src/apps`, `src/server/integrations.ts`, `scripts/check-capabilities.mjs` | §13 |
| Database table index | Which table holds what, and where it is read. | `src/server/db.ts`, `src/server/object-storage.ts`, `src/server/lanes.ts` | §14 |
| Gaps, known-broken, and unverified | What is known broken, unverified, or deliberately absent. | `src/server/orchestrator`, `src/server/live-transcription.ts`, `scripts/soak.mjs` | §15 |
| Weight | How much each subsystem weighs. | `src/server`, `src/web`, `src/providers` | §16 |
| What others do differently | How other projects solve the same problems. | `src/shared/env-allowlist.ts`, `src/providers/local-translate` | §17 |
| What Mute already has, against ten named products | Which named products Mute already matches. | `src/server/thread.ts`, `src/providers/docker/task-containers.ts`, `src/server/turn-traces.ts` | §18 |
| Recorded 2026-12-09: the free-tier bottleneck and what follows | The 2026-12-09 free-tier bottleneck and what followed. | `src/server/request-queue.ts`, `src/server/free-tier/gateway.ts`, `src/server/request-log.ts` | §19 |

# Code map index, one row per file

Where to look, file by file. Generated from `docs/code-map.md`, which stays the evidence: every row names the section that cites the source, so the next step is that section and not this file.

Measured 2026-12-15: the whole map is 32,299 tokens by Groq's own counter against an 8,000-token window on the free tier, so it cannot ride in one request. This index stays under 1,500 tokens; a section is what answers a question.

How to use it: find the row whose question matches, open the section it names, read that. If two rows could own it, take the one whose file is closer to the code that runs.

A change that adds a file, or moves a responsibility from one file to another, updates this index and `docs/code-map.md` in the same change. The row and the map are how the next question is answered, so a stale row is a wrong answer with a citation.

- `ARCHITECTURE.md` — the one page a newcomer reads first: one turn end to end, a Mermaid diagram of it, the processes and isolation, the credential store, the provider chain, and where to change ten common things. Ask: what happens to a message without opening a file? §1, §3, §7, §9
- `.github/workflows/live-turn.yml` — one real turn on the free registered key, dispatch-only: the provider, the model and the `[call]` lines it records beside the timeline. Ask: is the fast number from a real provider or from the stub? §31
- `scripts/first-run-chat-acceptance.mjs` — the walk to a thread, one message, and the send-to-painted-bubble timeline, in stub mode or in live mode. Ask: what does the first-run number actually measure? §31
- `scripts/merge-pr.ts` — merges a PR by number with the PR title as the subject, refusing a head marker. Ask: how does a merge made from the command line read like a merge made by a person? §13
- `.github/workflows/windows-build.yml` — the Windows installer a person downloads and runs: an Ubuntu job for the Linux runtime guest, a Windows job for the app, the Go transport and NSIS, published on a `mute-win-*` tag's release. Ask: where does the Windows download come from? §28
- `.github/workflows/soak.yml` — when a soak starts (a push to the leg script, never a merge), and the one shared concurrency group. Ask: why did this merge not start a soak? §26
- `desktop/main/flatpak-update.mjs` — the flatpak self-update path and the app id it does not own yet. Ask: can the desktop update itself? §26
- `deployment/release/signing.txt` — the expected signing certificate hash, empty until Mute publishes a signed build; while empty the installer refuses. Ask: what does the installer trust today? §29
- `deployment/release/install.sh` — the installer: this repository's releases only; it trusts the certificate hash in `deployment/release/signing.txt`, and while that is empty it refuses to install. Ask: what does the installer trust? §26
- `scripts/soak.mjs` — the 24-hour soak's conversation loop, its capability passes and the patterns it reads as a provider refusal. Ask: what does a soak row mean, and what counts as congestion? §25
- `.github/workflows/soak-leg.yml` — one leg of the soak: the key it expects, `--every 300`, and the boot it waits for. Ask: what did a soak leg actually run against? §25
- `scripts/start.mjs` — prepares the local Postgres and environment, then runs the server. Ask: how a local run starts? §1
- `src/server/index.ts` — the process entry: config, adapters, listen. Ask: what runs at boot? §1
- `src/server/composition.ts` — the only place that picks providers and builds services and routes. Ask: which provider is selected, and where services are wired? §1
- `src/server/db.ts` — the pool and the schema. Ask: which table holds a fact? §1
- `src/server/app.ts` — the Fastify app under /api. Ask: where a route lives? §2
- `src/server/access.ts` — owner key, bootstrap and exempt paths. Ask: how a request is authenticated? §2
- `src/server/thread.ts` — the turn loop: queue, lease, drain, cancel. Ask: what happens to a message after it arrives? §3
- `src/runtime/index.ts` — createAgentRuntime and runTurn: memory, the agent, tool results, the reply gate. Ask: what a turn does step by step? §3
- `src/runtime/turn.ts` — the contract the tools see. Ask: what a tool receives? §3
- `src/server/reply-gate.ts` — the gate a reply passes before the owner sees it. Ask: why a reply was held? §3
- `src/server/turn-meter.ts` — the meter the model reads: recorded tokens, wall time, today's calls. Ask: what has this session actually spent, and why is there no remaining figure? §3
- `src/runtime/prompt.ts` — the system prompt and the per-request body, which now carries the owner it belongs to (`ownerRef`, from `composition.ts`'s `ownerId`) so two owners never build the same body. Ask: what text the model is given, and could two owners get the same answer from a body cache? §4
- `src/shared/prompt-profile.ts` — the fixed prompt text by profile. Ask: which prompt text is sent? §4
- `src/runtime/document-text.ts` — extracts a PDF or Word file text before the request is built. Ask: how a document reaches the model? §4
- `src/runtime/page-text.ts` — reads up to two public links from the message before the request is built. Ask: how a linked page reaches the model on a tool-less turn? §3
- `src/runtime/skills/VENDOR.json` — source, upstream commit and folder hash for every vendored skill. Ask: where did this guide come from, and has it drifted? §4
- `src/shared/skill-hash.ts` — the published skills-lock-v2 content hash over a skill folder. Ask: how is a skill folder hashed? §4
- `src/shared/html-text.ts` — the markup-to-text rules: article over body, nav and footer dropped. Ask: what counts as a page's text? §3
- `src/providers/public-web/page.ts` — fetches one public page as markup over the guarded preview transport. Ask: how is a page fetched without a key or a browser? §3
- `src/shared/pdf-text.ts` — reads a PDF's text in process through pdfjs-dist, loaded on demand. Ask: how a PDF becomes text? §4
- `src/shared/docx-text.ts` — reads a .docx package with node:zlib and nothing else. Ask: how a Word file becomes text? §4
- `src/shared/deferred-reply.ts` — whether a reply promised more or stopped at the cap. Ask: why a turn was recorded as unfinished? §3
- `src/shared/request-limits.ts` — retry delays and the request policy numbers. Ask: how long a retry waits? §4
- `src/server/memory.ts` — the owner memory tree. Ask: where memory lives? §5
- `src/server/memory-recall.ts` — selects the relevant part per request. Ask: why a memory was or was not included? §5
- `src/runtime/tools.ts` — declares the agent tools and loads them on demand. Ask: which tools a turn has? §6
- `src/shared/autonomy.ts` — what a turn may do with nobody in it, and what an approval binds. Ask: why was this tool call refused? §6
- `src/shared/tool-declaration.ts` — the compact tool schema. Ask: how a tool is described to the model? §6
- `src/providers/pi/index.ts` — the Pi runtime: the model call, retries, the turn call budget. Ask: where a model call is made and retried? §6
- `src/server/models.ts` — the owner model connections and the free-tier endpoint. Ask: which model a turn uses? §7
- `tests/free-tier-wiring.test.ts` — the free-tier row must call the gateway, and the assertion at `:133` that keeps the provider-direct default alive. Ask: which behaviour is a test holding in place? §25
- `src/providers/pi/models.ts` — the Pi model runtime, and `finalizeProviderBodies`, which sends every provider body through `finalProviderBody`. Ask: which runtimes finalize a request body before it is sent? §26
- `src/providers/pi/memory-curator.ts` — the curator's own runtime, built when no access is resolved, and finalized like the turn's. Ask: why does the curator build a runtime of its own? §5, §26
- `src/server/free-tier/providers.ts` — freeTierChain: the provider rows and their models, in the owner's order. Ask: who decides the provider order? §7
- `src/server/free-tier/router.ts` — cooldowns, quota learning and pickRoute. Ask: why a provider was skipped? §7
- `src/shared/provider-request.ts` — `providerRequestExtras` and `finalProviderBody`: the one place a provider request body is finalized, called by the gateway, by the runtime's own call, and by every road that builds its own runtime through `finalizeProviderBodies`. Ask: who adds reasoning_effort and the token cap to a request? §7
- `src/server/free-tier/gateway.ts` — the free-tier HTTP door: finalizes the body through `provider-request.ts`, relays the stream, fails over on an empty answer. Ask: who builds the body sent to a provider? §7
- `src/server/free-tier/state-store.ts` — persists quota counters and cooldowns. Ask: what survives a restart? §7
- `src/server/free-tier/fallback.ts` — which candidate the chain moves to and why. Ask: where a failover goes next? §7
- `src/shared/model-quota.ts` — quota parsing and cooldown arithmetic. Ask: how a 429 becomes a wait? §7
- `src/shared/provider-wait.ts` — the wait a provider names, and whether a retry may ignore it. Ask: why a retry did not happen? §7
- `src/shared/provider-limit.ts` — the last provider refusal, so a turn can name it. Ask: why the owner was told a rate limit, not the cap? §7
- `src/shared/turn-budget.ts` — the counter that makes the call cap true, spent on every attempt. Ask: how many model calls a turn has made? §7
- `src/shared/request-priority.ts` — the answer lane and the internal lane. Ask: why internal work waited behind the answer? §7
- `src/server/browser-live.ts` — the browser frame stream. Ask: what the owner sees live? §8
- `src/providers/container-browser` — drives Chromium in its own container. Ask: how the browser is controlled? §8
- `src/server/vault.ts` — sealed logins, cards and personal data. Ask: where a secret lives? §9
- `src/server/vault-use.ts` — fills a secret without returning it to the model. Ask: how a fill happens? §9
- `src/server/schedules.ts` — owner-authored schedules as turns. Ask: when a schedule fires? §10
- `src/server/tasks.ts` — saved tasks and their lifecycle. Ask: what a background task does? §10
- `src/server/lanes.ts` — concurrency by lane. Ask: what may run at once? §10
- `desktop/main/main.mjs` — the Electron main process. Ask: what the desktop shell starts? §11
- `src/web/main.tsx` — the React entry. Ask: where the UI starts? §12
- `src/web/app.tsx` — the shell, routes and lazy pages. Ask: which page renders? §12
- `src/server/request-log.ts` — the [call] and [request] lines, per turn and per attempt. Ask: what a call cost and why it failed? §19
- `src/server/request-queue.ts` — paces requests. Ask: why a request waited? §19
- `src/server/initiative-candidates.ts` — what the initiative layer noticed, one row per finding. Ask: what did Mute notice and when? §22
- `src/server/initiative-watchers.ts` — the watchers that notice with no model: an unfinished turn nobody came back to, an open task whose check time passed, a schedule run whose turn failed, a stalled loop, an untouched project item, and an owner message nothing answered. Ask: what does Mute notice on its own, and from which rows? §22
- `src/server/initiative-policy.ts` — which watchers are live and which are dormant and why, and which deadlines initiative can actually see. Ask: is this watcher quiet because it is well, or because it has no source? §22
- `src/server/initiative-closures.ts` — how a dismissal is stored and when a dismissed matter comes back. Ask: the owner said no to this once, why is it in front of him again? §22
- `src/server/thread.ts` (`initiative-drain`, `claimTurns` lane) — how initiative work is kept off the owner's worker. Ask: why can't a turn nobody asked for sit in front of my message? §22
- `src/server/initiative-observe.ts` — the observe-only loop, its hard-wired lock, and the report at `<dataRoot>/initiative/observe.json`. Ask: what did the initiative layer see, and what stopped it from acting? §22
- `src/server/initiative-slice.ts` — the daily slice and the MUTE_INITIATIVE flag in front of the layer. Ask: can initiative spend a model call now, and what stops it eating the answer's slot? §22
- `src/server/initiative-digest.ts` — whether the initiative layer speaks, and the four caps that keep it quiet. Ask: why did Mute say nothing, or why did it say this much? §22
- `src/server/initiative-verify.ts` — the check runner: confirmed, contradicted, unknown, and why unknown is never success. Ask: did that action actually work, and what happens when the check cannot tell? §22
- `src/server/initiative-actions.ts` — the action record with its expectation written before it runs, opened by the sweep and checked a tick later. Ask: what did an initiative action expect to be true, and who wrote that before it acted? §22
- `src/server/initiative-sweep.ts` — the one sweep that runs every watcher, records candidates and ticks. Ask: what does the initiative layer do on its own every five minutes? §22
- `POST /api/initiative/sweep` — how to run the sweep today, by hand, and what it answers. Ask: how do I make the initiative layer look at the data right now? §22
- `src/providers/deskdive/session.ts` — the desktop hand: one MCP child per turn, six tools, a timeout that kills it. Ask: how does Mute click on a real screen? §23
- `src/runtime/desktop-tools.ts` — the six desktop tools behind `MUTE_DESKTOP_HAND`, off by default. Ask: can the model see the desktop tools, and who decided that? §23
- `src/web/components/live-line.tsx` — one line per tool call, and now the outcome it produced. Ask: what did that call actually return? §29
- `src/server/follow-ups.ts` — the follow-up record: state, whose turn, what it waits on, what was done, and when to look again. Ask: where does an open request live until it closes? §27
- `windows-client/` — the Windows hand: a Rust MCP server over stdio with the same six tool names, transport only so far. Ask: how does the brain drive a Windows machine? §28
- `src/server/free-tier/reply-error.ts` — a 200 whose whole reply is an error is a provider failure. Ask: why did a call that "succeeded" fail over? §29
- `src/server/api-anything/index.ts` — the optional read layer: pinned version, read-only argv, and drift means re-learn. Ask: how does Mute read a site without a browser? §30
- `src/server/free-tier/providers.ts` — the shipped chain and what a model may not be routed on: `freePlanBlocked` keeps a Workers AI model the free plan refuses out of the chain, and `browserUserAgent` is the string Groq accepts. Ask: why is this model not in the chain? §31
- `src/runtime/skills/tool-generation/SKILL.md` — the SOP for turning a GUI program into a CLI, and the six rules that came out of the trial. Ask: how does Mute get a new tool out of a program that has no CLI? §32
- `src/providers/local-voice/jarvis/loop.ts` — the hands-free turn: VAD opens it, a silence window closes it, speech to text runs early inside that window. Ask: how long is the silence before Mute answers? §33
- `src/server/versions.ts` — the immutable copy per version and the `current` pointer that moves by one rename. Ask: what is the owner running, and how does a rollback work? §35

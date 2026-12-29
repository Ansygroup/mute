# Report — Mute local complete

Built 2026-12-27 from Muse's local version (`mute-linux-design/source`,
`mute-local-trial`, accel kernel work). Original Rust, std only, zero dependencies.

## What was completed

- Black-room design: near-black ground, one warm light, amber Orbit edge,
  dashed route in room colours, English LTR, optional local background, reduced motion.
- Screens: first-run welcome, Home/chat, Tasks & projects, Memory, Files, Diagrams,
  Approvals, Settings/provider opt-in, Status/diagnostics.
- Core graph (`source/src/engine/graph.rs`, original): structured architecture +
  project/task/relation graph. Engine reads it for status summary, route explanation
  (graph path in every reply) and reply context card; Diagrams screen renders/edits
  the same graph (Shift+E drag/rename, local patch save, patch JSON + offline HTML
  export). Measured graph read on this machine: ~2 µs/read (summary+explanation+
  context card, averaged over 500 reads; data-structure read only, not model speed).
- Tidy diagram layout: four labelled lanes (Request path, Control & state,
  Projects, Tasks), 220x80 nodes in four columns, wrapped labels, orthogonal
  dashed routes through the gutters, edge labels on pills, horizontal scroll on
  narrow screens so text stays readable. Old saved layouts keep their labels but
  not their positions (layout-2 patches only).
- Diagram engine (`source/src/engine/diagram.rs`, original Rust): ten views from
  the same graph/state (architecture, workflow, sequence, timeline, tree,
  dataflow, lifecycle, ERD, class, waterfall), local architecture diagnosis,
  local PR-diff explanation (files/areas/risk flags, max 60000 bytes pasted),
  Excalidraw JSON export and one-slide PPTX export (stored-entry ZIP + XML,
  no library). Shift+E editing applies to Architecture; other views are read-only.
- Archify remainder (`source/src/engine/diagram_extra.rs`, original Rust),
  all connected to graph/tasks/memory/state/routing, no islands: local
  Mermaid import (flowchart, sequence, state, ER, class, timeline; unknown
  lines ignored, caps 60 nodes/60000 bytes) saved in state and rendered in
  the same stage with live graph summary + drift line; eight style presets
  (room, sketch, pastel, notebook, playbook, blueprint, mono, contrast)
  persisted in state and applied to stage/explainer/story; viewer locales
  en/fr/de/es, LTR only, persisted; one-page offline explainer from live
  graph/route/drift/tasks/memory; animated story HTML with play/pause
  (declared: not a video file); drift guard baseline snapshot in state,
  report of added/removed nodes/edges, drift line in state JSON, message
  replies and explainer.
- Persistent local state (`.mute-local/state.txt` or `MUTE_DATA_DIR`):
  onboarding, projects, tasks, memory notes, small text files, chat, approvals, settings.
- Engine: existing Rust kernel (router, instant, index, cache, ledger, providers,
  HTTP driver, hybrid, scout). Danger held, never executed.
- Standalone Linux ELF and Windows PE32+ executable, no Python, no Electron.

- Zero v1 (`source/src/engine/experts.rs`, original Rust): Mute's own
  model system, first measurable version. Hashed linear decision
  experts (4096 features, word/bigram/char-trigram, Arabic folding)
  with four heads: route, danger, privacy, intent. Trained locally
  at startup from 316 declared synthetic Arabic/English examples
  (no private data, no network, no keys) in ~8 ms on this machine.
  Held-out set: 68 unseen examples with different topics/phrasings.
  Measured: route 79.4% vs keyword-router baseline 44.1% on the same
  held-out set; danger 94.1%; privacy 83.8%; intent 69.1%; decision
  ~8-9 µs average (instant reply: decision before any model call).
  Deterministic danger gate stays above Zero; experts cannot un-hold.
  Learning: local correction traces persist in state, retrain behind
  a held-out + safety-canary gate; a poisoned correction in smoke is
  rejected and rolled back automatically. Graph/memory context card
  is reported with model status; every message reply carries Zero's
  decision. Multimodal intake v1: magic-byte format identification
  for image/audio/video/document, routed locally.
  Zero chameleon shaping per task/user/device via /api/model/adapt; browser-voice speech now; story HTML as current generation. Later stages, not claimed: voice/video understanding and
  generation, large-context memory, people-device training with
  explicit consent/anonymisation/gates/rollback. Big-lab ideas
  (MoE, teacher distillation, retrieval context) are inspiration
  only, nothing copied. Zero v1 is not a general LLM and does not
  claim frontier strength.

## Evidence

- `smoke.py` passed against the running Linux binary: health, onboarding,
  project, task add/toggle, memory, file, known-status answer, danger hold,
  approval review without execution, channels reported not connected, diagram graph
  nodes with no overlaps/patch persistence/offline export/reset, all ten diagram
  views with no node overlaps, diagnosis findings, diff explanation with secret
  and workflow risk flags, Excalidraw elements, PPTX zip integrity + slide text,
  graph explanation in replies, graph summary + measured read time in state.
- Real screenshots from the running Linux build: home, tasks, memory, files,
  diagrams (architecture, workflow, sequence, tools with sketch preset), Zero,
  explainer, story, approvals, settings, status (seeded demo data).
- Extended smoke also proves: 8 presets, style/locale persistence, all six
  Mermaid types with no node overlaps and connected graph/drift fields,
  explainer containing live task + memory + drift + route, story declaring
  animated HTML, drift baseline then a new task reported as added node,
  message reply carrying drift + graph explanation, state graph carrying
  preset/locale/mermaid/drift.
- Windows executable verified as PE32+ x86-64. Actual Windows execution was
  not tested here (no Windows/Wine on this machine); first run on Ansy's
  Windows machine is the real test. The build is unsigned; SmartScreen will warn.

## Remaining limits, honestly

- Default model is a deterministic stand-in. A real local model needs
  `MUTE_LOCAL_MODEL_PORT`; a provider needs Ansy's own key/model/endpoint opt-in.
- WhatsApp, Telegram and account channels are not connected; UI says so.
- Files are small local text files in state, not a full filesystem browser.
- No voice, no computer control, no publishing, no money action.
- Mermaid import is a local subset parser, not full Mermaid: exotic syntax
  is ignored rather than rendered; imported views are read-only (Shift+E
  edits Architecture). Story is animated HTML, not a video file. Viewer
  locales translate diagram headings only; the Mute interface stays English
  LTR. Drift guard compares against a locally saved baseline, not a remote
  repository or CI.
- This is the complete local scope possible now, not the full multi-channel product.

## Swarm Rebuild in the core (2026-12-27)

Original Rust `engine/swarm.rs`, adapted from Muse's own local slice
(accel-2026-12-26/15-swarm-evolve), no external code. Parallel teams
(cap 10, dynamic by ready width), dependencies from the core graph
(task after project after state; model after kernel after UI), shared
content-hash cache across runs, fallen-worker requeue/retry, immediate
cancel (stop checked inside the work loop), live start/done/cache/retry/
abort events with team/worker/cursor lighting diagram nodes. Server is
now thread-per-connection with engine/state serialized; swarm status and
cancel bypass that lock.

Measured on this build's real source files (`swarm_bench.py`, 19 files,
~299,000 bytes, 61 inferred deps, declared hash burn, 5 runs): before
sequential 87-91 ms, after swarm 46-86 ms (1.0-2.0x, typically ~1.9x;
3 teams, max 5 concurrent, same result hash every run), warm rerun
1.9-3.2 ms with 19/19 cache hits.
Smoke covers retry (attempts = units+1), warm cache identity, cancel
mid-run, and before/after bench equality. Limits: work is a declared
hash burn, not semantic rebuild/compile; graph units are capped as the
diagram is; Windows run untested here, unsigned; model stand-in and
channels not connected as before.

## Channels + PCP (2026-12-28)

- Channels: WhatsApp/Telegram cards, setup state machine
  (not_connected / awaiting_user_action), official setup steps,
  local inbox/outbox persisted in state, Zero decision per message,
  danger held into Approvals, message→task, send blocked honestly.
  Neither channel is connected; no official free personal-account
  adapter is wired in, and Mute says so.
- PCP: revocable short-lived links (hash-only storage), MCP-style
  tool gate with allowlisted read scopes, local PCP communication,
  proposed limited edits with exact approval + rollback, audit.
- Smoke covers channels + PCP end to end (scope gate, revoke,
  token not leaked in listing, write held→approved once→rollback,
  message local_only). Screenshots: screenshot-channels.png,
  screenshot-pcp.png (real running Linux build, demo data declared).

## PCP read/write + agent task queue (2026-12-28)

- Scopes split into read slices (status/graph/channels/model/
  diagram/tasks), `write` (proposed limited edits + local
  messages) and `queue`; tools outside a link's scopes are
  refused and audited. UI presets: worker (read+queue), partner
  (read+write+queue), writer, single-read.
- Registered agents (max 64 per link, bound to the link) with
  role/capabilities and heartbeat; one shared queue with
  enqueue/distribute, role-matched claim (one running item per
  agent, lease 1-600s), queue heartbeat, expired-lease requeue,
  dependencies unlocking only on done, failed requeue up to 3
  attempts, release, and result rollback/cancel/held-approve in
  the local UI. Zero reads enqueued titles; danger/private items
  are held for exact local approval. Local distribute turns
  Swarm/graph units into queue items carrying graph dependencies
  and node ids; queue reads return the graph summary.
- Smoke covers: read-only link refused queue/write tools, worker
  tools/list, 3 agents claiming 3 different items, one-running
  gate, heartbeats, dependency blocking/unlocking, failed
  requeue, release, lease expiry reclaim, role matching, result
  rollback, danger held -> approved -> cancelled, Swarm
  distribution into the queue, audit, token not leaked.
  Screenshot: screenshot-pcp.png (real running Linux build,
  seeded demo agents/queue declared).
- Limits: queue items are shared work titles/results only (no
  memory/files/chat bodies); agents are identities on a link, not
  authenticated people; the link is a loopback capability, so a
  partner still needs the token Ansy hands over and network reach
  to this machine. Windows run untested here, unsigned; model
  stand-in and channels not connected as before.

## Zero graph-route in chat, Rust-fast (2026-12-29)
Per-request Python sidecar spawn made graph-route ~82ms p50 and
chat never called it. Keyword routing ported to Rust in-process
(same registry/weights/confidence/device rules), wired into
`/api/message` as `zero.graph_route` on non-held turns only.
Same 10 synthetic tasks x3: HTTP graph-route p50 82.411 ->
0.844ms, correct 30/30 both; chat route present/correct 0/30 ->
30/30. Graph-evidence routes and graph-memory still use the
Python sidecar. Chat total latency not claimed improved
(stand-in reply path dominates). Tests 42/42. Evidence:
`zero-graph-latency/before.json`, `after.json`, `bench.py`.

## Zero graph-memory in Rust (2026-12-29)
graph-memory was the last hot Python-spawn path (~80-195ms class).
Ported to Rust in-process (`engine/zero_graph.rs`
graph_memory_fast): same supplied facts/documents contract, entity
nodes + co-mention edges, IDF seed + 2-hop propagation, budgeted
document pack, secret-named input dropped, response
engine="rust-graph". graph-plan still uses the Python sidecar
(cold path, named limit); graph-evidence graph-route too.
Same 10 synthetic tasks x3 (62 facts + 31 documents):
HTTP graph-memory p50 83.089 -> 3.047ms, p95 103.363 -> 3.426ms,
correct 30/30 both; Python spawn reference p50 ~75-80ms.
cargo test --release 43/43. Binary 1,889,640 bytes sha256
196d779ac3de62baa3f439713920a839cbd1656520fd597f1ac60e41f6702a21.
Restarted local 8765 via restore-services.sh after replacing
./mute: mute-8765=200, pcp-8766=404, pcp-external=404, live
graph-memory smoke returned engine rust-graph. Evidence:
zero-graph-memory-latency/{bench.py,before.json,after.json}.
Limits: synthetic tasks only; entity extraction is heuristic
(capitalized/snake/camel/acronym), serialized_bytes is an
estimate of the same shape, not byte-identical to Python json.
Local only, no push.

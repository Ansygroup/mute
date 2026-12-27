# Mute local complete

Standalone local Mute built from Muse's original Rust kernel. English LTR interface,
approved black-room design with a dashed route, one warm light, optional local background.

## Run

Linux: `./mute`
Windows: double-click `Mute.exe`

Mute opens `http://127.0.0.1:8765` in the default browser. Keep the Mute window open.
Local state is stored in `.mute-local/state.txt` beside the working directory,
or in `MUTE_DATA_DIR` when set.

## Screens

Home/chat, Tasks & projects, Memory, Files, Diagrams, Approvals, Settings, Zero, Status, first-run welcome.
Diagrams is Mute's core graph (architecture, projects, tasks, relations): the engine
reads it for status, route explanation and reply context, and the screen edits the
same graph offline with Shift+E (drag nodes, rename labels, local save, patch JSON /
standalone HTML export). Ten tidy lane views come from the same graph/state:
architecture, workflow, sequence, timeline, tree, dataflow, lifecycle, ERD, class
and waterfall. Diagnose architecture reads the graph locally (hubs, disconnected
channels, provider/model warnings, held approvals); Explain a change parses a
unified PR diff you paste locally (files, areas, risk flags). Exports also include
Excalidraw JSON and a one-slide PPTX, both generated in Rust with no library.
Original implementation; no external diagram tool, no network.
Remaining Archify-style benefits are built in and connected, not islands:
local Mermaid import (flowchart, sequence, state, ER, class, timeline) parsed
in Rust and saved with Mute state; eight style presets (black room, sketch,
pastel, notebook, playbook, blueprint, mono, high contrast); viewer locales
English/French/German/Spanish (LTR only); a one-page offline explainer and an
animated story page (animated HTML, not a video file) generated from live
graph/tasks/memory; and a drift guard that snapshots the graph baseline and
reports added/removed nodes and edges. Drift state appears in Status data,
message replies and the explainer; imported Mermaid renders in the same stage
and reports the live graph summary.
Tasks, projects, memory notes, small local text files, chat history, approvals and settings persist locally.

## Zero — Mute's own model (v1)

Zero is Mute's own model system, built for strong + light + fast +
instant reply with large effective context from graph/memory instead
of giant weights. V1 is real and measured: hashed linear decision
experts in Rust (routing, danger, privacy, intent; Arabic + English),
trained on-device in milliseconds from declared synthetic templates,
evaluated on a held-out set, learning from local corrections behind
a held-out + safety-canary gate with rollback. The deterministic
danger gate stays above Zero. Format intake identifies
image/audio/video/document files locally by magic bytes.

Zero is a chameleon: /api/model/adapt reshapes experts/context/focus per task, user and device (phone/weak/laptop); browser speech speaks results now; animated story HTML is the current video-shaped generation. Later Zero stages (not claimed now): voice/video understanding and
generation, larger-context memory, small local speech/chat experts,
and training on people's devices only with explicit consent,
anonymised patterns, held-out gates and rollback. Ideas from big-lab
research (mixture of experts, distillation from a teacher, retrieval
context) are inspiration only; no code or weights are copied.

## Honest scope

- Default model: deterministic stand-in, labelled in the UI.
- Local model: set `MUTE_LOCAL_MODEL_PORT` to a loopback llama.cpp-compatible server.
- Provider HTTP: opt-in only. Set `MUTE_PROVIDER_HTTP=1` plus your own key slot,
  model and endpoint in the environment before launch. Keys are never entered in the page.
- WhatsApp, Telegram and account channels: not connected in this local build.
- Danger requests are held for approval and never executed.
- No publishing, no money action, no account creation.

## Build

Linux: `source/build-linux.sh`
Windows cross-build from Linux: `source/build-windows.sh` (needs Rust windows-gnu target,
clang and llvm tools; no mingw gcc).

## Swarm Rebuild

Diagrams screen: **Run swarm** rebuilds the core graph (architecture,
projects, tasks, local files) with parallel Rust worker teams (cap 10),
graph dependencies, a cache shared across runs, fallen-worker retry and
immediate cancel. Live events/cursors come from real worker events and
nodes light up on the diagram. `swarm_bench.py` measures before/after on
this build's real source files against a running Mute. Work is a declared
deterministic hash burn proportional to body size: it measures the swarm
machinery, not semantic rebuilding or compiling.

## Channels (WhatsApp / Telegram) + PCP

- **Channels screen**: real WhatsApp/Telegram structure with honest
  state — neither channel is connected in this build. Local
  inbox/outbox only; Zero reads every message, danger is held, a
  message can become a task, and sending is blocked until Ansy
  completes official setup (WhatsApp Cloud API / Telegram BotFather)
  with his own account and a verified adapter exists. No fake
  accounts, no secrets in the page, credential slots are env names
  only (presence checked, values never read or shown).
- **PCP (Pirate Context Protocol)**: short-lived (max 1h), revocable
  scoped capability links for Instinct and many worker agents,
  MCP-style `tools/list` + `tools/call` at `POST /pcp/<token>/mcp`,
  snapshot at `GET /pcp/<token>` — no Telegram needed. Scopes:
  read slices (status/graph/channels/model/diagram/tasks),
  `write`, and `queue`; a tool outside the link's scopes is refused
  and audited. No memory/files/chat/channel bodies, no
  secrets/private data. Communication is local PCP messages only
  (nothing external; Zero reads them, danger held). Write-scope
  edits are proposed and limited (task/project create, task
  rename, diagram label): they never run via link, exact local
  approval executes once, and rollback reverses once.
- **PCP task queue**: queue-scope agents register
  (`mute.agent.register`, max 64 per link, bound to that link),
  heartbeat, and share one queue: `mute.queue.enqueue` /
  `distribute` (many items at once), `claim` (role-matched,
  dependencies done, one running item per agent, lease),
  `queue.heartbeat` (extend lease; expired leases requeue),
  `result` (done unlocks dependents; failed requeues, max 3
  attempts), `release`. Zero reads every enqueued title:
  danger/private work is held for exact local approval. The PCP
  screen distributes Swarm/graph units into the queue with their
  graph dependencies, and can approve held items, cancel, or roll
  a result back to queued. Queue writes touch only the queue —
  never files, accounts, money or publishing. Only token hashes
  are stored; every use/claim/result/edit is audited locally.

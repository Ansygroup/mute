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
- Persistent local state (`.mute-local/state.txt` or `MUTE_DATA_DIR`):
  onboarding, projects, tasks, memory notes, small text files, chat, approvals, settings.
- Engine: existing Rust kernel (router, instant, index, cache, ledger, providers,
  HTTP driver, hybrid, scout). Danger held, never executed.
- Standalone Linux ELF and Windows PE32+ executable, no Python, no Electron.

## Evidence

- `smoke.py` passed against the running Linux binary: health, onboarding,
  project, task add/toggle, memory, file, known-status answer, danger hold,
  approval review without execution, channels reported not connected, diagram graph
  nodes with no overlaps/patch persistence/offline export/reset, all ten diagram
  views with no node overlaps, diagnosis findings, diff explanation with secret
  and workflow risk flags, Excalidraw elements, PPTX zip integrity + slide text,
  graph explanation in replies, graph summary + measured read time in state.
- Real screenshots from the running Linux build: home, tasks, memory, files,
  diagrams (architecture, workflow, sequence), approvals, settings, status (seeded demo data).
- Windows executable verified as PE32+ x86-64. Actual Windows execution was
  not tested here (no Windows/Wine on this machine); first run on Ansy's
  Windows machine is the real test. The build is unsigned; SmartScreen will warn.

## Remaining limits, honestly

- Default model is a deterministic stand-in. A real local model needs
  `MUTE_LOCAL_MODEL_PORT`; a provider needs Ansy's own key/model/endpoint opt-in.
- WhatsApp, Telegram and account channels are not connected; UI says so.
- Files are small local text files in state, not a full filesystem browser.
- No voice, no computer control, no publishing, no money action.
- This is the complete local scope possible now, not the full multi-channel product.

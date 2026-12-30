# Zero light skills — video + documents

Original sidecar `zero_media_docs.py` (Python stdlib only), wired in
Rust as `engine::media_docs`, same pattern as `voice/zero_voice.py`.
Inspired by the *idea* of tools like yt-dlp/LibreOffice; no code,
prompts or assets copied from them.

## Endpoints
- `GET /api/skills/media-docs/status`
- `POST /api/skills/document` `{path, format?}` — docx/xlsx/pptx/pdf
  open + convert (txt/md/json, csv per xlsx sheet) + extractive summary.
- `POST /api/skills/video-link` `{url|path, consent:true, lawful:true, target_mb?}`
  — consent + lawful-use attestation mandatory, enforced in Rust and
  again in the sidecar. Platform/protected pages: public metadata
  only, never downloaded/circumvented, no cookies/auth. Direct media
  links the user has rights to: capped download (200MB), local
  probe/transcribe/summarise/shrink. Local files: same pipeline.

## Measured 2026-12-28 (this device)
Documents (real Zero output files): docx 37,937B -> 1,632 chars in
0.021s; xlsx 6,109B -> 1 sheet/9 lines/1,425 chars + CSV in 0.004s;
pptx 3,877B -> 3 slides/801 chars in 0.009s; pdf 3,375B -> 1,560
chars via local pdftotext in 0.075s. Summaries extractive.
Video gate: no consent -> held, nothing fetched. Metadata link
(example.com) 0.773s. Real local 26.7s video (4,391,154B): local
transcript + extractive summary + shrink to 1,813,307B (target
2,000,000B) in 11.971s total.
Cargo: 32 passed, `route_is_fast` timing failed once under load
(685us) and passed on retry.

## Honest limits
- No protected/DRM/platform-stream download; metadata only there.
- Document conversion is text/structure, not layout fidelity; no OCR
  for scanned PDF; xlsx formulas show cached values; macros never run.
- Transcription quality = local whisper model; Arabic remains weaker.
- Summary is extractive, not model-written.
- New binary built at source/target/release/Mute; running server on
  8765 still holds the older version until restart.

## Creative skills (2026-12-28)
Original, inspired-not-copied: `zero_creative.py` + `engine/creative.rs`.
- `POST /api/skills/ui-pattern` {brief} — original UI pattern advice + HTML wireframe.
- `POST /api/skills/content-template` {topic} — original post/reel/carousel templates.
- `POST /api/skills/explainer` {script,title} — code-drawn scenes MP4 via PIL+ffmpeg, silent audio; voiceover is the voice stage. Not AI video generation.
Measured: ui-pattern wireframe 680B instant; content templates 891B instant;
explainer 4 scenes/12s, 45,457B, ~4s render. cargo test 33/33.

## Tools skills (2026-12-28, original)
- `zero_tools.py` — clips (ffmpeg scene/silence + scored candidates + optional cut),
  phone-recipe (small checkable dry-run steps, risky gated), clean-room
  (study/build/compare spec from user description), binary-inspect
  (own files + consent only, static read, never executed).
- Endpoints: POST /api/skills/clips|phone-recipe|clean-room|binary-inspect,
  GET /api/skills/tools/status. Inspired-not-copied; no decompilation.

## Looped weight-space path expert (2026-12-28)
`zero_looped.py` + `POST /api/skills/looped-path`: hand-set weights
(4 neighbour weights = 1, goal pinned 0) encode one min-plus
distance-propagation step, looped to a fixed point; no training.
Unseen test (300 solvable mazes, sizes 12-24, wall p=0.28, seeds
20261229/20261230): solved 300/300 and optimal vs BFS 300/300 in
both runs, avg 37.6 loops, 1.136 ms/maze (frontier evaluation).
Greedy Manhattan baseline solved 6/300 and 13/300. Random-weight
ablation optimal 71/300 and 57/300. Honest limit: this is dynamic
programming expressed as weights, exact only for unweighted grids;
classic BFS is equally exact and simpler -- the value is the
small-expert pattern for tasks with a known algorithmic step.

## Research skills (2026-12-28, original)
Ideas from public research (MobileMoE/MiniCPM fine-grained experts +
shared expert; sparse associative table from weight-space follow-ups;
federated-learning secret-leakage filtering), no code/weights copied:
`zero_research.py` + `engine/research.rs`.
- `POST /api/skills/moe-route` {text} — top-2 of 8 small routed
  experts + always-on shared expert; reports active fraction vs dense.
- `POST /api/skills/assoc-memory` {query, facts?} — explicit readable
  fact rows, inverted index reads only candidate rows; wrong answer
  points at one fixable row.
- `POST /api/skills/learn-filter` {text} — credentials/unpredictable
  tokens reject the sample from personal learning; contact details
  redacted; secret values never echoed.
Measured (`zero_research.py bench`, this device): MoE 40 authored
Arabic/English cases, single top1 32/32, compound top2-both 8/8
(top1-only partial credit 8/16), avg active fraction 0.247 vs dense
1.0, route ~22us. Assoc memory 24 real project fact rows + 976
synthetic distractors: hits 24/24, avg 3.8 rows read of 1000,
~0.03ms/query, one-row correction local. Learn filter: benign learn
20/20, fake-secret reject 20/20, contact redact 5/5, no secret echoed.
cargo test --release 33/33; live endpoints smoked on a temp port.
Honest limits: experts are keyword scorers, not trained neural nets,
and MoE cases are implementer-authored (not field accuracy); assoc
accuracy is on 24 known rows, distractors synthetic for scale; learn
filter is pattern+entropy heuristics, not a privacy guarantee --
novel secret formats can pass, so consent + secure aggregation are
still required before any federated learning.

## Game & 3D skill (2026-12-28, original)
Idea from game-tooling references (Godot/Jolt/Terrain3D/material/
mesh-optimiser class tools); no code, assets, or formats copied
(OBJ/JSON/PNG are open interchange formats): `zero_game3d.py`
(stdlib only) + `engine/game3d.rs`, registry skill `game3d`.
- `POST /api/skills/game3d` {mode, brief?, seed?} with modes
  scene|terrain|materials|physics|mesh-opt|bench;
  `GET /api/skills/game3d/status`.
- scene: seeded fBm terrain + 40 placed primitives (rock/crate/
  pillar/amber marker, geometric only) + materials + light +
  camera -> scene.json + terrain OBJ + hill-shaded preview PNG.
- terrain: value-noise heightmap, slope/walkable stats, OBJ+normals.
- materials: 8 procedural definitions (colour/roughness/metallic)
  + tileable noise texture PNGs, seam edge diff measured.
- physics: 24 rigid spheres, gravity/restitution/friction,
  terrain ground, sphere-sphere impulses, fixed 120Hz step.
- mesh-opt: vertex welding, degenerate/duplicate removal,
  grid-cluster LOD, 16-bit quantised byte accounting, max error.
Measured (`zero_game3d.py bench --seed 7`, this device, total
2.86s): scene 40 objects, 4,225 verts/8,192 tris, walkable
98.5%, preview 72,261B, 0.70s; terrain 129x129, 16,641 verts/
32,768 tris, walkable 96.7%, 0.60s; 6 material textures 128px,
seam diff 0.20-0.39 (near-seamless), 1.04s; physics 24 bodies x
6s/720 steps, 133 ground bounces, 5 sphere collisions, 24/24
resting, 0 below ground, energy 531.24 -> 53.23, 0.46s; mesh-opt
soup 15,360 verts/5,120 tris/184,320B -> welded 2,562 verts ->
LOD 368 verts/732 tris/10,992B quantised (-85.7% tris, -94.0%
bytes, max position error 0.157), 0.06s. Deterministic: same
seed -> identical scene.json/preview hashes. cargo test --release
33/33; live endpoint smoked on a temp port (status/physics/scene
ok, bad mode rejected). Evidence: `zero-game3d/bench-results.json`.
Honest limits: not a game engine -- no GPU render (preview is
top-down hill-shading), no animation/navigation/audio; physics is
spheres only (no rotation/joints/continuous collision, fast
bodies can tunnel, O(n^2) pairs); LOD is grid clustering, not
edge-collapse simplification; materials are parameter definitions
+ noise textures, not a shader system. Server on 8765 still holds
the older version until restart; new binary in
`source/target/release/Mute`.

## Repo map + compressed context (2026-12-28, original)
Idea class from repo-diagram / whole-repo-one-page references
(GitDiagram/Gitingest class); no code, prompts, assets or formats
copied, and no code is uploaded anywhere: `zero_repo.py` (stdlib
only) + `engine/repo.rs`, registry skills `repo-map`/`context-pack`.
- `POST /api/skills/repo-map` {path} — local directory only:
  languages, entrypoints, hubs, heuristic local import edges,
  orphans, largest files. Secret-named files (.env, *.pem, keys,
  credentials) and binaries are never read; nothing is executed.
- `POST /api/skills/context-pack` {path, query, budget} — ranks
  files by path/symbol/content term evidence and emits one
  budgeted markdown pack (map header + symbols + relevant line
  windows, secret-looking values redacted) with compression ratio.
- `GET /api/skills/repo/status`.
Measured (`zero_repo.py bench`, this device): Mute source tree
40 files / 736,470B / 15,288 lines mapped in 0.209s, 33 local
edges; 4 question packs at 12,000-char budget in 0.21-0.24s each,
~2,950 est. tokens, 58-108x smaller than the tree. Mute Phone tree
(read-only scan, its code not run): 228 files / 2,978,542B /
57,557 lines mapped in 1.386s; packs 0.86-0.94s, 248-271x smaller
for relevant queries. Synthetic safety checks 5/5: local edge
found, .env never read, fake secret redacted, binary skipped,
pack within budget. cargo test --release 39/39; live endpoints
smoked on a temp port (status/map/pack ok). Evidence:
`zero-repo-bench.json`.
Honest limits: import resolution and symbols are regex heuristics
(Swift/Kotlin same-module types produce few edges: 4 on Mute
Phone), ranking is term evidence not embeddings, token count is a
chars/4 estimate, and a pack is a reading aid, not a substitute
for reading the files it points at. Server on 8765 still holds
the older version until restart; new binary in
`source/target/release/Mute` (1,772,920B).

## Graph memory + derivative routing (2026-12-29, original)
Idea class only (knowledge-graph memory, confidence routing to
specialised internal derivatives, device-tier fit); no code,
prompts, weights or formats copied from any graph/routing project:
`zero_graph.py` (stdlib only) + `engine/zero_graph.rs` (not
`engine/graph.rs`, which is the architecture graph), registry
skills `graph-memory`/`graph-route` with English+Arabic keywords.
Zero is the only visible model; derivatives are internal
(core/security/code/media/game/research/creative/phone/data).
- `GET /api/skills/graph/status`
- `POST /api/skills/graph-route` {query, device?, downloaded?
  (csv or array), facts?, documents?, source?} — primary/secondary
  derivative, confidence, margin, where it runs
  (on_device/download only the needed one/remote_big), evidence.
  Low confidence (<0.45) or too heavy for the tier escalates to
  big Zero and downloads nothing. source: supplied (default,
  facts/documents in the request), skills (build graph from the
  local skills dir), none (keyword only).
- `POST /api/skills/graph-memory` {query, facts?, documents?,
  budget?} — facts are lines `subj|rel|obj`; documents are blocks
  split by a `---` line, first line `title | tag1,tag2`. Returns
  graph-hop hits + budgeted context pack. Caps: 200 facts,
  50 documents, 20k chars each; secret-named input dropped.
- `POST /api/skills/graph-plan` {device?, usage? "code:9,media:2"}
  — greedy value-density subset for the tier budget, core
  mandatory: the small Zero never downloads all derivatives.
Measured 2026-12-29 (this device, `zero_graph.py bench`, evidence
`zero_graph_bench.json`): synthetic 240 docs/120 queries route
1.0 (keyword-only also 1.0), noisy 3+2 route 0.9833, retrieval
recall@5 1.0, graph-only probe recall@5 1.0 vs flat no-hops 0.0,
context reduction 0.9635, route p50 ~0.19ms. Real local skills
dir: doc recall@3 7/7, route 10/10, context reduction ~0.969,
route p50 ~1.3ms (graph build from skills dir ~45-95ms).
Arabic routing: 9/9 implementer-authored cases (synthetic; before
this wiring Arabic queries scored 0 and always escalated).
cargo test --release 41/41 (39 before + 2 zero_graph). Live
endpoints smoked on a temp port (synthetic input): status,
Arabic route -> code/download, game on low_phone -> remote_big,
vague -> escalate_big, source=skills route with graph evidence,
graph-memory 2-hop hit, plan, bad device -> 400. Endpoint wall
time 82-162ms, dominated by per-request Python sidecar startup,
not routing.
Sizes: derivative size_mb/ram_mb (all 785MB, phone plan 375MB of
400MB, low_phone 100MB of 150MB) are PLANNING ESTIMATES, labelled
`size_basis` in every response -- no derivative weights exist yet
to measure. What is measured is today's sidecar code per
derivative (`measured_sidecar_bytes`): core 36,619B, code
27,943B, media 18,672B, game 23,648B, research 21,358B, creative
7,655B, phone 7,338B, security/data none yet. Code size is not
model size.
Honest limits: stateless per request -- no persistent graph is
stored or synced yet (to_json/delta_since exist; consent +
storage + small<->big transport design still needed, and chat
does not call graph-route yet, it is an endpoint/registry skill).
Entity extraction is regex/heuristic, scoring is term evidence
not embeddings, confidence is a hand-shaped logistic, not trained
calibration; Arabic keywords are exact-token (no clitic folding
like zero_research), so dialect forms can miss and escalate.
Per-request sidecar spawn (~80ms+) breaks the instant-reply bar
for chat use; a long-lived sidecar or Rust port is the fix.
Server on 8765 still holds the older version until restart; new
binary in `source/target/release/Mute`.

### Graph-route latency fix (2026-12-29, Rust port + chat wiring)
Keyword confidence routing now runs in-process in Rust
(`engine/zero_graph.rs::graph_route_fast`, same registry/weights/
confidence/device rules as `zero_graph.py route()` without a
graph); chat (`/api/message`) calls it on every non-held turn and
returns it as `zero.graph_route` (danger/approval-hold turns get
`null`, gate first). Endpoint `graph-route` uses the fast path
for source=none or supplied-with-no-facts/documents; graph
evidence routes (source=skills, supplied facts/documents) and
graph-memory still use the Python sidecar (~80-195ms), named in
fast responses as `engine:"rust-keyword"`.
Measured same 10 synthetic tasks x3, loopback temp port,
evidence `zero-graph-latency/{before,after}.json` + `bench.py`:
HTTP graph-route p50 82.411ms -> 0.844ms (~98x), p95 102.376 ->
1.091ms, correct 30/30 both; chat graph_route present/correct
0/30 -> 30/30. Chat total p50 14.121 -> 22.070ms and p95 ~1.3s
both runs: that is the stand-in/local reply path, not routing,
and is not claimed improved. cargo test --release 42/42.
Server on 8765 still holds the older binary until restart; new
binary `source/target/release/Mute` (1,811,680B).

### zero_mobile_tester.py — mobile persona-tester harness (2026-12-29)
Original skill; idea-only inspiration from
pierridotite/mobile-agent-testers (MIT), no code/text/personas
copied. Six original personas (Arabic reader, large text, dark fast
tapper, first-time, low vision, impatient) × 5 tasks with goals,
stop rules (payment/secret/sign-in hard stops), and explicit
denominators. Ingests a screenshot/action trace (accessibility-tree
style elements) and detects missing label, tiny tap target, low
contrast (WCAG ratio from declared colours), dead end, and repeated
screen; scores pass/fail per persona; bug report cites step +
screenshot reference per finding. Standard library only, no network,
no model spend. Wiring plan for Mute Phone CI traces:
`zero_mobile_tester_plan.md` (plan only; no Mute Phone code run or
edited, CI + Ansy's iPhone stay first real proof).
Measured SYNTHETIC only (`zero_mobile_tester_bench.json`): planted
defects detected 140/140 across 6 personas × 5 tasks, clean-trace
false positives 0, clean traces pass 5/5 per persona, planted traces
0/5, ~2.5ms per full synthetic suite (50 suites). Author-made
planted defects prove the detectors fire, not real-device testing:
no pixels read, declared colours only, elements missing from a
trace are invisible, Arabic shaping/RTL and large-text truncation
unmeasured until real CI traces exist.

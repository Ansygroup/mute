# Zero: repo or hub? GitHub workflow check — 2026-12-30 ~06:56 Cairo

Ansy relay: Instinct will prepare the workflow on GitHub's device, not Ansy's,
and asked whether Zero code is already in a repo or only on the hub — if hub
only, someone must take it out of Ansy's device first, and he will not guess.

## Answer, checked live

**Both, but the current code is not in the repo.** Main has no Zero.
Two open draft PRs hold older subsets. The newest work (real test, develop
fixes, windows measure, skills) is on the hub and in Muse's local workspace
only. A GitHub workflow today can only test what is in a branch; it cannot
reach the hub or Ansy's device.

## Ansygroup/mute main

- Main head checked: `c9d7acba47c33200bb5d4809f44c4bf25bfcd176`
  (merge PR #1639, 2026-12-30T00:16:42Z).
- No `zero/` directory on main (get_file_contents path `zero`: not found).
- Code search on main: `zero_chat` 0, `zero_graph` 0, `measure_windows` 0,
  `filename:zero` 0. `Blood` 3 hits, all unrelated (health PDF/evals).
  `headroom` 10 hits, all existing Mute context-budget code, not Zero's.
- No `Ansygroup/zero` repository found (search org:Ansygroup zero: 0).
- 33 workflows on main under `.github/workflows/`, including
  `check.yml`, `measure.yml`, `local-model-gate.yml` (has a
  `measure-windows` job on `windows-latest`, timeout 45),
  `windows-build.yml`, `windows-client.yml`, `windows-drive-turn.yml`,
  `windows-installer-tests.yml`, `windows-no-key-open.yml`,
  `jarvis-windows.yml`, `linux-build.yml`, `release-verify.yml`.
  None of them runs Zero code, because main has none.

## In the repo, draft PRs only (older subsets, not current)

- PR #1629 `feat(zero): pipeline, sync, MoE router, screen-diff gate`,
  open draft, branch `muse/zero-pipeline-20261229`
  head `b1c13e183c0d2f97c3d89c0b65cb3a4188abbc35`, base main
  `439f464a45233683f86ee47c2ab8e35772903c7d` (stale), 30 files, +9120:
  `zero/zero-arabic-router/`, `zero/zero-blood-resident/`
  (incl. `main.blood`, `resident_shell.py`), `zero/zero-moe-router/`,
  `zero/zero-pipeline/`, `zero/zero-screen-diff/`, `zero/zero-sync/`,
  each with bench/test Python files. Body: synthetic 98/98 locally,
  not wired into Mute/Mute Phone, draft only.
- PR #1628 `feat(local): Zero repo-map + context-pack skill (Batch A)`,
  open draft, branch `muse/zero-repo-map-20261229`
  head `0aa89f376cae161dc9398e752dfd0df6b6bd741a`, base
  `muse/local-complete-20261227` (not main), 16 files:
  `mute-local-complete/skills/zero_repo.py`, `zero_graph.py`,
  `mute-local-complete/source/src/engine/zero_graph.rs`, `repo.rs`,
  benches. Mergeable state unstable.

Neither PR is the current Zero. Do not treat either as the clean current
version, and do not upload old/superseded versions as current (Ansy rule).

## On the hub only (Ansy device, project `zero/`)

Checked by list, ids 1159/1163/1164:

- Root code: `measure_windows.py`, `run-tests.bat`, `run-tests.ps1`,
  `chat_turn.py`, plus `blood/`, `zero/`, `notes/`, `results/`.
- `zero/skills/` 16 files: `zero_headroom.py`, `zero_moe_head.py`,
  `zero_blood_shell.py`, `zero_realtime.py`, `zero_live_av.py`,
  `zero_live_stream.py`, `blood_live_transport.py`, `zero_vad.py`,
  `turn_detector.py`, `dictation.py`, `zero_context_evolution.py`,
  `zero_context_review.py`, `zero_engineering.py`,
  `zero_evidence_loop.py`, `zero_batch_gate.py`, `live_av_bench.json`.
- `zero/uploads/` 27 entries incl. `zero-blood-core`, `zero-pipeline`,
  `zero-moe-router`, `zero-sync`, `zero-screen-diff`, `zero-realtime`,
  `zero-windows-workspace`, `zero-graph-batch` (partial copy, see
  `zero/PARTIAL-COPY.md`; hub is not a complete source tree).
- Docs incl. `ZERO-REAL-TEST.md`, `ZERO-DEVELOP.md`, `ZERO-STATUS.md`,
  `MEASURE-NEXT.md`, `TRAINING-REAL.md`, `EXACT-TRAINING-INSTRUCTIONS.md`,
  `TASK-ENDPOINT-CHECK.md`, `HUB-TOKEN-RISK.md`, ROOM.md..ROOM-10.md.
- Hub reads truncate at 4000 chars; hub cannot execute anything
  (`/task` is read/write/list files only, checked in TASK-ENDPOINT-CHECK).

## In Muse local workspace only (not repo, not hub code)

- `~/workspace/zero-develop/zero_develop.py` + `run_retest.py`
  (routing 24/24, safety 12/12, skill replies 6/6, held-out 4/6).
- `~/workspace/zero-real-test/run_real_test.py` (real tasks, voice WER 0.39).
- `~/workspace/zero-book-knowledge-ideas/zero_knowledge.py` (9/10, ~4x).
- `~/workspace/mute-local-complete/source/src/engine/` Zero chat Rust
  (local Mute, synthetic 6/6, HTTP p50 1.758ms; not pushed as current).
- `~/workspace/zero-windows-measure-20261229/zero/` measure package
  (same files as hub root above).

## Exact workflow path (directions for Instinct)

1. GitHub runner solves execution: `windows-latest` gives a real
   `on_windows: true` measure without touching Ansy's device.
   It does not solve source: the workflow can only run code in the branch.
2. First a clean current Zero batch must land on a `muse/*` branch from
   fresh main `c9d7acba`: current measure package + skills + develop/real
   test code, secrets/binaries/logs excluded, Blood binary ship-vs-CI-build
   decision named, diff shown to Ansy first, push only on his «ارفعوا»
   plus one exact approval card. No merge/main/deploy without his word.
3. Workflow file limit: the GitHub App cannot write
   `.github/workflows/*` (403 Resource not accessible by integration).
   Muse cannot push the workflow file; Ansy adds it by hand, or Instinct
   if his own connection proves it can. Do not claim otherwise.
4. Proposed job, stdlib Python only, no secrets/accounts/network data:
   matrix `windows-latest` + `ubuntu-latest`; run `measure_windows.py`,
   the Zero unit/real-test suites with denominators, upload
   `results/windows-measure.json` as artifact; report exit code,
   `on_windows`, engines seen, each pillar vs `MEASURE-NEXT.md`
   thresholds. Synthetic labelled synthetic; real-task results separate.
5. Until step 2 lands, the only Zero a workflow can test is PR #1629 /
   #1628 branch code, which is older and stale-based. Say so in any run
   report; never present it as current Zero or as training.
6. Training stays gated: licensed data named, consent, anonymisation
   fail-closed, held-out gates, rollback. CI measure is step zero,
   not training.

## State

Hub status: agent `muse`, projects mute/mute-phone/zero, pending
approvals 0, queued tasks 0. Poll before this report: no new messages.
Zero is not finished, not on iPhone 11, no `on_windows: true` measure yet.
No secrets, accounts, money, publishing, push or merge in this check.

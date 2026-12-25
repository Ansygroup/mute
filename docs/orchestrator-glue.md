# Orchestrator: the state of the wiring

The dispatcher, the bounds and the turn-based worker are in `src/server/orchestrator/`. This file
records what is finished, what is not, and the exact next step, so the work does not depend on a
note held anywhere else.

## Finished and merged

- `limits.ts`: `countingSlots(3)` holds the parallel cap, `withTokenCeiling` refuses to start a
  worker once the run has spent `MUTE_ORCHESTRATOR_TOKENS` (120,000 by default), and a worker that
  reports no tokens stops the run instead of counting zero.
- `wire.ts`: `runOrchestrated` takes `enqueue` and `awaitTurn` as functions, gives each worker a
  source id (`orchestrator:<runId>:<taskId>:<attempt>`), and applies the bounds before a turn is
  written. `MUTE_ORCHESTRATOR` stays off unless a deployment sets it.
- Per-turn tokens are readable: `src/server/turn-usage.ts` collects usage with an
  `AsyncLocalStorage` store, `src/server/request-log.ts` feeds it where usage is already read,
  `turns.prompt_tokens`/`completion_tokens` are nullable columns with no backfill (a turn from
  before the change stays unknown rather than becoming free), and `thread.ts` wraps the turn's
  model work and writes the totals, leaving both columns null when no provider reported usage.
- `turns.ts`: a worker is an ordinary background turn in a session of its own, enqueued through
  the same path as a scheduled turn; `awaitWorkerTurn` reads the status, the answer and the two
  token columns from the turn's row. The route reads its worker rows itself, owner-scoped, and
  a row with null in either token column is unmeasured there, so the run stops instead of
  pricing the missing side as zero.

## The route

`route.ts` starts a run, capped at three tasks, behind the flag: `POST /api/orchestrator/runs`
answers 202 with the run id, `GET /api/orchestrator/runs/:runId` reads the state back, and
`POST /api/orchestrator/runs/:runId/stop` stops it. With the flag off the route refuses and
enqueues nothing. The run goes through the gated caller, so each worker reserves its estimated
cost before its turn exists and settles against the tokens its row reports. The ceilings bound
what may start, not what a running worker finally spends: a settle past a ceiling is recorded
and stops the gate, so no further worker starts. The route is free-only — a positive dollars
ceiling is refused until a priced route supplies a dollars-per-token price, rather than capping
nothing and settling at $0. A worker whose report names no evidence is listed in the run's
`unverified`; its dispatcher report still says done, so consumers must check that list. The
registry is in memory, so a restart forgets a run's result but never its turns, whose rows
keep the `orchestrator:<runId>:` source prefix — which is also the scope Stop cancels by.

## Two rules that cost time to learn

- A new skipped test breaks the build: the suite's skip ceiling is twenty and the `check` job
  fails above it (it was a `check-skipped` job until 2026-12-23, when the ceiling became a step in
  `check` so a run did not wait twice for a runner slot). Move a check that cannot run in CI into
  `scripts/` and wire it as a step that says it did not run, rather than skipping a test.
- Never force-push a pull request branch; merge `main` into it instead.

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

## Not finished

A turn's tokens are not readable, so `awaitTurn` can answer "the turn finished, here is what it
said" and nothing about cost. `RuntimeResult` (`src/ports/agent.ts`) carries no counts, and
`src/server/request-log.ts` writes them to a log line with no turn id. The run therefore fails
closed rather than spending unmeasured.

## The next step, in order

1. `src/server/turn-usage.ts` holds an `AsyncLocalStorage` store: `withinTurnUsage(work)`,
   `addTurnUsage(usage)` and `turnUsage()`. A response with no usage adds nothing, and a turn with
   no usage at all returns `undefined`: unknown is not zero.
2. `src/server/request-log.ts` calls `addTurnUsage(parsed?.usage)` beside the existing `[usage]`
   log line, so the number is collected where it is already read.
3. `src/server/db.ts` adds two nullable columns to `turns`: `prompt_tokens` and `completion_tokens`.
   No backfill: a turn from before this change stays unknown rather than becoming free.
4. Wrap the turn's model work in `withinTurnUsage`. The call is
   `const result = await dependencies.runTurn({ ... })` in `src/server/thread.ts` around line 3086;
   its argument object literal runs past line 3200, so find the matching close by indentation
   before editing, and prefer wrapping the enclosing function over wrapping the call.
5. After it, write the totals, leaving the columns null when `turnUsage()` is undefined:

   ```ts
   const tokens = turnUsage();
   if (tokens)
     await pool.query(
       'UPDATE turns SET prompt_tokens=$1, completion_tokens=$2 WHERE id=$3 AND owner_id=$4',
       [tokens.prompt, tokens.completion, turnId, ownerId],
     );
   ```

6. `awaitTurn` reads the two columns; a worker whose row has null in both is unpriceable, and the
   run stops with the message `limits.ts` already produces.
7. Then the route that starts a run, capped at three tasks, behind the flag.
8. Tests: a turn that reports usage stores the sum; a turn whose provider reports none leaves both
   columns null.

## Two rules that cost time to learn

- A new skipped test breaks the build: the suite's skip ceiling is twenty and the `check` job
  fails above it (it was a `check-skipped` job until 2026-12-23, when the ceiling became a step in
  `check` so a run did not wait twice for a runner slot). Move a check that cannot run in CI into `scripts/` and wire it as a step that
  says it did not run, rather than skipping a test.
- Never force-push a pull request branch; merge `main` into it instead.

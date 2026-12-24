---
name: mute-turns
description: Change how a turn or a task is created, queued, run, resumed, settled or cancelled. Use for src/server/thread.ts, tasks.ts, the composition wiring, and anything that enqueues work.
---

# Turns and tasks

There is one turn path. `enqueueTurn` (`src/server/thread.ts:885`) puts a turn on `thread-drain`; a
scheduled wake calls it too (`schedules.ts`), and so does a task's continuation. A second queue is a
second set of bugs.

`drainThread` claims with `claimTurns` and runs `executeTurn` (`thread.ts:2302`, `:2562`).

## The five things a change must keep

1. **Billed before it runs.** The turn is wrapped in `ledger.withTurn` (`composition.ts`), which
   writes one `model_usage` row per request and refuses at the month's cap. `model_usage` is the only
   cost ledger, and execution ids stay internal.
2. **One turn at a time per session.** A task's session is its own id, so its work cannot interleave
   with the chat. A run's workers get a session of their own (`src/server/orchestrator/turns.ts`): a
   worker without one queues behind the owner's chat and writes its messages into it.
3. **No automatic retry after a side effect**, an approval, or a reply that has started. One bounded
   retry is allowed only on provably read-only, pre-commit transport failures.
4. **Every write from a turn goes through `withTurnLock`** (`thread.ts:579`), fenced by the lease.
5. **Stop is a scope.** If you add a way to start work, add the scope that cancels it
   (`cancelTurns`, `thread.ts:1333`), or Stop cancels the task and leaves its workers spending.

## Task state

`tasks.revision` and `applied_revision` decide whether the agent may still finish a task: `finish`
refuses when the owner has an update it has not read. `settle` closes a task only when nothing is
queued, no check is due, and nothing is waiting. A task that can close while a part was dropped is
worse than one that fails: the owner can act on failed.

## A change here needs

- a test that goes red when the invariant is removed, not a test of the shape it produces;
- the stop path named in the pull request: what happens to the work you added when Stop is pressed;
- `pnpm run typecheck` is `bun check --no-script`, never a bare `tsc`.

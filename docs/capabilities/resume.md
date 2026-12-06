# Resume after interruption

A turn that stops mid-call leaves a tool call in flight. Today the resume path restarts at the
first unfinished step and asks again for every pending external step
(`src/shared/resume-plan.ts`, six tests). What it cannot do yet is say what happened to a call
that had already started, because the call itself is not persisted. This capability starts with
that decision, kept pure so it can be tested without a database.

## Inputs

- One pending call: `id`, `tool`, `kind` (`read`, `write`, `send`, `pay`, `publish`) and
  `status` (`pending`, `started`, `done`, `refused`), as the stopping turn last recorded it.
- The kind is the same set `resume-plan.ts` already uses, so a step and a call agree on what
  counts as external.

## Outputs

- `run`: the call may run now.
- `skip`: the call finished; running it again would duplicate the effect.
- `ask`: the result is unknown and the effect is external, so the owner decides.
- `refuse`: the call must not run until someone checks what landed, or asks again after a
  refusal.

## Rules

- A call recorded `done` is skipped, never replayed.
- A call recorded `pending` never reached the wire, so it runs.
- A call recorded `started` is judged by its kind: a read runs again, a local write is refused,
  and an external call (send, pay, publish) asks the owner because its result is unknown.
- A call recorded `refused` is not retried automatically; the refusal has to be revisited.
- The decision is pure: same input, same answer, no clock and no database.

## Rejections

- A call whose status is not one of the four recorded values is not accepted; the schema that
  stores it refuses the row rather than guessing a decision.
- An external call marked `done` without a recorded result is still skipped: the runtime treats
  the recorded status as what the turn knew, and a missing result is a gap to report, not a
  reason to run the call again.

## Measurement

Before: the resume path could only say "this step is not done" — 6 tests, none about a call
that had started, and nothing stored. After: 6 decisions covered by 6 tests in
`tests/resume-call.test.ts`, plus 1 database test in `tests/resume-persistence.test.ts` against
PostgreSQL 16.2 that stores two calls, reads back `run` for the one that never started and `ask`
for the interrupted send, then proves a re-record keeps one row, counts a second attempt and
keeps the idempotency key.

The store is `src/server/pending-calls.ts`: `record`, `setStatus`, `clear`, `load` and `decide`
over one table, `pending_tool_calls`, keyed by owner, turn and call id.

## Wiring

`src/runtime/index.ts` wraps the one funnel every tool call passes through, `runTool`. Before a
call goes out it records the row as `started` with the tool's kind from
`src/shared/call-kind.ts`, and only a returned result marks it `done`. A call that throws keeps
its `started` status, because a failed request may still have landed.

When a turn resumes, the runtime reads the turn's rows, turns them into one note through
`resumeCallNote`, puts that note in front of the resumed instruction, and clears the rows so the
same ask is not repeated on the next resume. The note names the call, its id and what the turn
must do: ask the owner about an interrupted send, pay or publish, and check what landed before
re-running an interrupted write.

`src/shared/call-kind.ts` classifies the 25 tool names this build registers: 4 read, 14 write,
6 send, 1 pay, 0 publish. A name it does not know is treated as external, so an unknown tool that
had started asks the owner instead of running again.

## Measurement, wiring

Before: nothing recorded a call in flight, so a resumed turn had no way to know what had already
gone out. After: 4 tests in `tests/resume-wiring.test.ts` for the classification and the note
(including the interrupted send that must ask), and 1 database test in
`tests/resume-wiring-store.test.ts` against PostgreSQL 16.2 that records a started send, reads
back `ask`, marks it done, reads back `skip` without counting a second attempt, then clears the
turn. The typecheck over 698 files is clean.

# Restart recovery

A restart leaves turns marked `running` that no process is working on. Before this capability
every one of them failed and the owner was told to reply to continue, so a restart lost work that
had started nothing outside. This capability picks such a turn up again, once, and leaves the rest
to the owner.

## Inputs

- Every turn of the owner whose status is `running` when the process starts, read in creation
  order from `turns`.
- For each one: `restart_resumes`, `outside_action_at`, any approval for the turn in `confirmed`,
  `executing`, `uncertain` or `completed`, and the pending tool calls stored for it in
  `pending_tool_calls`.

## Outputs

- One decision per turn: `resume: true`, or `resume: false` with a refusal
  (`already-resumed`, `outside-action`, `call-in-flight`, `unknown-calls`) and the tool names that
  blocked it.
- `requeueRestartedTurn`: `true` when the turn was put back in the queue, `false` when it was not.

## Rules

- A turn is resumed only when nothing outside it could have started: no `outside_action_at`, no
  approval in flight, and no pending call whose decision is `ask` or `refuse`. A call recorded
  `pending` or `done` does not stop it.
- A resumed turn keeps its id, its session and its messages. It is set to `queued` with
  `restart_resumes` raised to 1, so the runtime reads the pending-call note for the same turn and
  continues the same conversation.
- A turn is resumed at most once. A turn that is already at `restart_resumes` 1 fails instead,
  which is what stops a restart loop from repeating work forever.
- A turn that is refused fails with the same interruption notice the owner already knows, and the
  notice is written by the model from the same instructions. The refusal code is internal and
  never reaches the owner.
- The turn keeps its `source`; `restart_resumes` is what marks it, so nothing treats the run as a
  new request from the owner.

## Rejections

- `requeueRestartedTurn` refuses a turn that is not `running`, and a turn whose
  `restart_resumes` is not 0. The caller then fails the turn with the interruption notice.
- A turn whose pending calls cannot be read is refused with `unknown-calls`. Not knowing what was
  in flight is treated as an unknown outside effect, not as nothing in flight.
- When the pending-call store is not wired, every stranded turn fails, which is the behaviour
  before this capability.

## Measurement

Before: 0 turns were resumed after a restart, and every stranded turn produced an interruption
notice; 0 tests covered the decision. After: 7 decisions covered by 7 tests in
`tests/restart-recovery-plan.test.ts`, which run without a database, and 1 database test in
`tests/restart-recovery.test.ts` against PostgreSQL that stores five stranded turns, reads back
`resume` for the clean one and a refusal for the other four, proves a second requeue is refused,
and proves a turn that restarted once is refused after it is set back to `running`. The database
test runs in CI where `TEST_DATABASE_URL` is set and is skipped locally. The end-to-end suite proves
the same contract against a running server: a turn whose work was only thinking continues by itself
after a crash and finishes with no interruption notice, and a turn with a send recorded as started
is not resumed and gets the notice.

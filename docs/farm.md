# The farm

One request in, N workers, one answer out.

The farm does not make one task faster. It makes ten tasks finish in about the time of two. Most of
a task's wall time is a worker waiting on the model, and waiting overlaps: ten workers waiting cost
the same as one worker waiting. Nothing about the farm is compute. What it spends is tokens and
coordination, which is why every bound below is about spend and why the farm refuses work that does
not split.

It is also not one mind that delegates. A worker holds its own context and its own state, so no
single context has to hold the whole job. That is the argument for separate workers, and it is the
opposite of the obvious one.

## The picture

```mermaid
flowchart LR
  O["Owner: one request"] --> R["farm_runs<br/>budget, deadline, workers, state"]
  R --> I["farm_items<br/>one row per item, claimed once"]
  I -->|claim| Q["turns queue<br/>thread-drain (the only queue)"]
  Q -->|claimTurns, fenced, leased| W1["worker: a task<br/>own session, own container"]
  Q --> W2["worker: a task"]
  Q --> W3["worker: a task"]
  W1 --> G{"trust gate<br/>decideToolCall"}
  W2 --> G
  W3 --> G
  R -.->|"permits: action + target, counted"| G
  R -.->|"ceiling read inside each turn"| W1
  R -.->|"stop: cancel + abort in flight"| W3
  W1 --> A["one answer<br/>done / failed / running / needs you"]
  W2 --> A
  W3 --> A
  A --> O
```

The same picture as text, for a terminal:

```
owner request
   |
   v
[farm_run: budget_usd, deadline, workers, state, permits]
   |
   +--> item 1 --claim--> turn queue --claimTurns--> worker (task, own session, own container) --+
   +--> item 2 --claim--> turn queue --claimTurns--> worker ------------------------------------+
   +--> item 3 --claim--> turn queue --claimTurns--> worker ------------------------------------+
                                                                                               |
   every worker tool call --> trust gate (decideToolCall) <-- permits held by the RUN ---------+
   ceiling --> read inside each worker turn          stop --> cancel + abort in flight          |
                                                                                               v
                                                                    one answer: done / failed /
                                                                    running / needs you
```

## The four properties

**1. One queue, and a task is claimed exactly once.** There is no second queue and no second claim
mechanism. An item is claimed by one statement over its own row (`FOR UPDATE SKIP LOCKED` inside the
same statement that checks the ceiling, the deadline and the cap), and the worker it becomes is a
turn claimed by `claimTurns`, which already fences a claim with `fence_token` and `lease_expires_at`
under the thread lock. Two schedulers take two different items, never the same one. A worker that
dies mid-task has its lease expire, `sweepExpiredTurns` fails that turn and aborts it, and its write
after that is refused by the fence, so the item cannot be handed to a second worker while the first
might still be alive. A retry is a new item row and a new turn, with its own source id.

**2. Authority does not multiply.** A worker turn is `turnKind: 'initiative'`: nobody is behind that
turn. The permission belongs to the run, as a permit (action + target + remaining) that the owner
gave when he asked for the work, and every worker tool call is decided by the same
`decideToolCall` every other turn uses, with a permit in place of an approval. One permit shared by
a hundred workers is one yes: the permit is taken by a conditional `UPDATE ... WHERE remaining > 0`,
so the hundredth worker is refused, not queued behind a promise. A tool classified `never` (`pay`,
`sign_in`) stays refused even when the run holds a permit for it. A worker is never confined by a
list of tool names: a tool added tomorrow is decided by its classification, not by whether its name
looks like `pay`. Net: a farm can do exactly what the one agent the owner was talking to could have
done, and nothing a hundred of them could do between them.

**3. A budget and a stop per run.** The run carries a dollar ceiling, a wall-clock deadline and a
worker cap. The scheduler refuses to start the next worker once any of them is reached, and the
ceiling is also read inside each worker's turn as its check-in, so a run whose scheduler has died
still stops mid-turn rather than spending to the end. A call whose price was never recorded makes
the run's spend unknowable rather than zero, so that call stops the run the same way a reached
ceiling does: it is not counted as free against the cap, and the stop line says how many such
calls there were. The stop is `state='stopping'` plus
`cancelTurns` on the run's own sessions plus `abortTurns`, which aborts the turn controllers already
running: a stop reaches workers in flight, not only the next one. A task mid-flight when the stop
lands keeps whatever it already wrote in its own folder, is marked `cancelled`, and appears in the
answer under "needs you" with the reason, so nothing is silently lost and nothing is silently
finished.

**4. One answer.** The run's answer is one object read from what the workers already recorded: their
task rows, their last turn, the `model_usage` ledger. It has four sections (done, failed with the
reason, still running, needs you), the totals, and one headline line: `8 of 10 done, 1 failed, 1
still running. It took 6m for 41m of work. Spent $0.31.` Workers never post into the conversation:
ten reports is the failure mode, not the feature.

## What a worker is

A worker is a task: the existing thing, with its own session and its own container. The farm is a
scheduler over tasks.

- The claim, the fence, the lease and the sweep already exist for turns. A parallel agent system
  would duplicate all four and get one of them subtly wrong.
- A task already has its own session, so its own context, which is the reason to run it separately.
- A task already gets its own container from `container-per-task`, so two workers never share files.
- Cost per worker is already a read, not a count (`dispatch-cost.ts`).
- Verification, the task card and the tasks board already exist, so a worker's result is visible the
  way the owner already reads work.

## What the eleventh worker costs

Up to the model lane's cap, a worker adds its own spend and no wall time: its waiting happens beside
everyone else's. Past the cap it adds the same spend and also pushes its own wall time onto every
worker queued behind it. So the cap is where tokens per minute stops improving, not a preference.

Measured tonight on this machine: 2,200 ms of 2,837 ms per task is the model waiting (78%, across
three provider calls). Ten tasks at that shape finish in about two tasks' time; the eleventh worker
adds its tokens and, once the lane is full, its wall time as well.

## When the farm refuses to fan out

A rule, not a judgement the operator makes each time:

1. Fewer than two items. One item is one task; the farm only adds coordination.
2. Any item waits on another item. That is a chain, and the farm would run it in the wrong order.
3. The ceiling divided by the items is less than what one task of this kind has been costing. The
   ceiling would cut workers off before they finish, which is worse than not starting them.

A refusal is a result: the owner is told which rule stopped it and what would change the answer
(more budget, fewer items, or run it as one task).

## What is built tonight

- `src/server/farm/authority.ts`: the worker gate. Permits, `decideWorkerCall`, and the note that
  reaches the owner when a worker wants something the run does not hold.
- `src/server/farm/bounds.ts`: the three ceilings, the refusal lines, the marginal-worker sentence
  and the fan-out rule.
- `src/server/farm/store.ts`: `farm_runs`, `farm_items`, `farm_permits`, `farm_notes`; the claim,
  the lease that keeps one scheduler per run, spend read from `model_usage`, and the one query
  behind the answer.
- `src/server/farm/report.ts`: the one answer, its four sections and its headline.
- `src/server/farm/schedule.ts`: the scheduler, and `stopFarm` for the owner's stop.
- `src/server/farm/checkin.ts`: the ceiling as a worker turn's check-in.
- `src/server/db.ts`, `src/server/tasks.ts`: `farm_run_id` on turns and tasks.
- Tests: `tests/farm-authority.test.ts`, `tests/farm-bounds.test.ts`, `tests/farm-report.test.ts`,
  `tests/farm-schedule.test.ts` (a store that behaves like the tables), and
  `tests/farm-store.test.ts` (real Postgres, runs in the live job).

## What is next

1. The entry point: a `farm` tool classified `owner`, so a background turn cannot start one, with
   `start`, `stop` and `report` actions.
2. The wiring, in three named places: `thread.ts` passes `turnKind: 'initiative'` when
   `turn.farm_run_id` is set, and takes `checkIn` from `farmCheckIn` for those turns; `composition.ts`
   supplies the run's `ApprovalPort` from `permitsFor(runId, taskId)`; the `task` start path stamps
   `farm_run_id` on the task and its turn.
3. One live test for the claim under two real schedulers, in the `check-live` job.

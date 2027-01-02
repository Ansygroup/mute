# parts

Running one task as several agents at the same time, then one agent that merges them into the single
answer the owner reads.

## Inputs

The `parts` tool takes the task in one or two sentences (`request`), the parts, and one merge agent.
A part is an `id`, a `title`, an `instruction`, and optionally the ids it `needs`. The merge agent is
a `title` and an `instruction` for what to do with the parts together.

At the module level, `runParts` takes a plan and two functions the caller supplies: `runPart`, which
runs one part, and `runMerge`, which runs the merge agent. The runtime supplies both from the same
subagent machinery `delegate` uses.

## Outputs

The merge agent's answer, which is the one result the owner reads; every part's own record with its
agent id, its state, its words and its wall time; the run's wall time, what the same parts cost one
at a time, the most parts that ran at once, and the coordination cost.

The turn also records the split in its own events: one `parts_plan` event carrying every part
including the ones that have not started, then one `part_status` event per change carrying the part's
agent id, which is also its browser id.

## Rules

- Only independent parts run together. A part that names another waits for it, and the order is
  computed from those names rather than from the order the plan lists them in.
- A plan is refused before any part runs when it has a cycle, a need that names no part, a duplicate
  id, or more parts than the deployment runs at once (`agentLimits.parallelParts`, three).
- Every part is given the whole task and its facts as well as its own instruction, and each part's
  result joins the context the later parts and the merge agent read. No part starts from a blank
  context and the merge agent reads results rather than summaries of summaries.
- Each part runs as its own subagent with its own run id, session and browser, so two agents share no
  cookie jar and no workspace directory, and each agent's work can be watched in its own browser.
- One merge agent, after every part, and it is the only thing that delivers.
- The browser is bounded separately: two live sessions by default, so three parts that each need a
  browser run as three agents but their browsers take turns.

## Rejections

- A cyclic plan, an unknown need, a duplicate id, an empty part, or a plan over the cap is refused
  with the reason, and no part runs.
- A part that throws is that part's outcome, not the run's: the other parts keep going and the merge
  agent is told which part is missing, so the answer names the gap instead of filling it in.
- A part that stops before it finishes is recorded as needing the owner, not as a failure.
- A stopped run does not merge what it has.
- A plan whose parts the screen cannot read shows the parts that started instead of failing.

## Measurement

23 tests green across `tests/parts-plan.test.ts` (9), `tests/parts-run.test.ts` (9),
`tests/parts-tool.test.ts` (2) and `tests/parts-events.test.ts` (4).

`pnpm run measure:parts` on 2027-01-01, three parts of 1.2 s, 1.5 s and 0.9 s and a 0.7 s merge, three
rounds each: 4,301 ms one after another with one agent against 2,201 ms with three parts at once, of
which 700 ms is the merge, 1.95x. What the split saves is the parts' total minus the slowest part,
and the merge spends part of that back.

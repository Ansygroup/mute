---
name: mute-test-evidence
description: Prove a case can fail before you trust it. Use when you add or change a test, claim a fix is covered, or report a green run.
---

# Test evidence

A case that has never been red is not evidence. It proves the code does what the case says, not that
the case can catch the bug. Write the case, watch it fail for the reason the defect gives, put the
fix back, watch it pass. The commit says you did, with the numbers.

## Why

`tests/turn-clock-driven.test.ts` held a case asserting that a turn the clock stopped ends `failed`
with stop cause `limit`. It passed on a tree with the timer's own settle deleted, in 329 ms: the
abort made the parked work throw, and the catch settled the row. Two paths settle that row, the case
could not tell them apart, and a green that survives the fix being deleted is worse than no test. It
was withdrawn (`10f2ff940`, `210b5bb6f`) and came back only when the fake clock carried its disarm
half and the case asserted the sentence the notice shows, straight after the clock fired
(`a4f466c15`).

## The removal you run

- Revert the fix, keep the case, run it. It must fail, and fail on the assertion that names the
  defect, not on a timeout or an unrelated error.
- Restore the fix, run it again. Same case, green.
- The commit carries the removal, what it produced (the pass count or the time), and the assertion
  that caught it. `8c8713616` and `a4f466c15` are the shape to copy.

## A filtered run is not a run

`--test-name-pattern` reports what ran, not what you meant to run: this tree has read `# pass 1`
with every subtest filtered out. Read `# tests` and `# skipped` beside `# pass`, and look for the
case's own name in the output. `# pass 1` on its own says nothing about the case you wrote.

## When the rule cannot be followed

- The path cannot be reached by a test: a live model, a real provider, a stop that never returns.
  Then do not ship a green that survives removal. Withdraw the case (`10f2ff940`) and say in the
  pull request which check would prove it, with the issue number.
- A case that only documents an open defect is removed with the issue rather than kept skipped: the
  suite's skip ceiling counts promises, and a spent slot stops meaning anything (`69e959b9d`).
- If the removal cannot be isolated, say that instead of implying a proof you did not run.

Adapted from obra/superpowers (Jesse Vincent), MIT: test-driven-development and
verification-before-completion.

# Behaviour checks that are red today

No check is red today. Behaviour 1's check went green when `sideEffect` landed, so it moved into
the blocking glob (`tests/behaviour-starts-without-asking.test.ts`) in the same change, which is
the rule this file exists to enforce.

One row per check that fails on main, and why it is allowed to. A check outside the blocking glob
is invisible unless something names it here, so a row is the only thing that keeps a red check from
being a shelf.

Two rules, and the runner enforces both (`scripts/behaviour-check.mjs`):

- A red check with no row here fails the job. That is a check somebody added and forgot.
- A check here that has gone green fails the job too, the same day. It moves into `tests/*.test.ts`,
  the blocking glob, and its row is deleted in the same commit. A green check left outside the
  required set is a check that will be deleted by the first person who finds it inconvenient.

| check | behaviour | what it would catch | green when |
| ----- | --------- | ------------------- | ---------- |

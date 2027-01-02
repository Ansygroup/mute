# The desktop suite's state

What `desktop/test/*.test.mjs` reports today, and the rule for quoting it.

**Snapshot, not a property.** Taken 2027-01-02 between 14:01 and 14:02 EET with
`node --test --test-reporter=tap desktop/test/*.test.mjs` (exit 1 both runs), on the same box and the same
tree, with only the harness's two globals different. The "before" row is `origin/main` without them; the
"after" row is the branch that added them, `72763c9b9` ("test(desktop): the harness supplies the two globals main.mjs reads"), which is now merged.

|        | tests | pass | fail | cancelled | skipped | `reading 'then'` | `performance is not defined` | `setInterval is not defined` |
| ------ | ----- | ---- | ---- | --------- | ------- | ---------------- | ---------------------------- | ---------------------------- |
| before | 716   | 461  | 249  | 0         | 6       | 99               | 17                           | 11                           |
| after  | 573   | 338  | 25   | 204       | 6       | 0                | 0                            | 0                            |

Both rows sum: 461 + 249 + 0 + 6 = 716, and 338 + 25 + 204 + 6 = 573.

**Why the totals fall when the fix goes in.** The pending-promise fault - a promise that never settles -
keeps the event loop alive, and the runner cancels the test when it gives up waiting. What used to run to
a failure line is now recorded as a cancellation. **An earlier reading of this, that the totals fell
because suites that used to die at load now run their own cases, was backwards**, and it is corrected
here rather than left to circulate.

**The rule: any number quoted from this suite carries `cancelled` beside it.** "338 of 573 pass" is the
honest sentence. "25 failures" is half of one, and the half it leaves out is the larger.

**The 25 and the 204 are both consequences of one unfixed lifecycle fault**, so the 25 is not the
remaining work. Nothing here says the lifecycle fault is small; it says the signature collapse was real
and the count of it is not a failure count.

**On CI:** the `check-desktop` job reads 716 / 463 / 247 on a fresh head (job `165041883295`, 2027-01-02),
up from 714 / 459 / 249 that morning because two merges added tests. The 247 is stable while the totals
move, which is what makes it one standing red rather than drift - and `check-desktop` is outside the
`check` rollup's needs, so it does not block a merge.

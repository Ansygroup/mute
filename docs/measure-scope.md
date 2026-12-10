# What the measure rows cover, and what they do not

Written 2026-12-10 against `origin/main` `8f1ac1e`. Meant to sit beside
`docs/measure.md` so the next person reading a row knows what the row answers.

## The rows are server-side only

`measure/run.sh` records four things: boot to ready, idle RSS after 5 and 15
minutes, peak RAM and CPU during one task, and errors by severity. There is no
web number anywhere in it: no first interactive, no first paint, no bytes for
`/api/state`. Searching `run.sh` for first paint, interactive or paint returns
nothing.

So a row cannot answer whether a change to the chat page's read path worked.
`#573` (5a1d35b: response compression in `app.ts`, batched queries in `db.ts`,
`ledger.ts`, `memory.ts`, `vault.ts`, `integrations.ts`, and the web hooks and
streams) is exactly that kind of change: its effect lands in first interactive
and in the payload bytes the chat page reads, and neither is measured. The next
row, whenever it runs, will report server weight after 165 commits. It will not
report `#573`.

If `#573` is to be judged, one web number has to be added first. The cheapest is
the response bytes of `/api/state` and the chat page's first interactive, taken
from the same run.

## What changed between the last row and `8f1ac1e`, counted from the tree

The last row is 2026-12-08T16:28Z on `1733797c`. Between that commit and
`8f1ac1e`, counted with `git` and no runner:

| | 1733797c | 8f1ac1e | change |
|---|---|---|---|
| runtime deps / dev deps | 50 / 52 | 50 / 52 | none |
| `pnpm-lock.yaml` | 336,042 B | 336,606 B | +564 B |
| TypeScript files in `src/` | 510 | 547 | +37 |
| lines of TypeScript in `src/` | 119,705 | 125,891 | +6,186 (+5.2%) |
| skill directories | 94 | 203 | +109 |
| `src/runtime/prompt.ts` | 34,472 B | 37,943 B | +3,471 (+10.1%) |
| `src/runtime/tools.ts` | 110,335 B | 122,163 B | +11,828 (+10.7%) |
| `src/server/owner-instructions.ts` | 16,851 B | 16,851 B | none |
| `src/server/trust-jev-policy.ts` | 20,118 B | 20,118 B | none |

These are file and line counts, not runtime weight. They say the surface the
server loads grew about 5% and the two prompt-carrying files grew about 10%,
while the dependency set did not move at all. They do not predict idle RSS.

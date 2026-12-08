# Upstream ports: what was taken, what was left out, what was declined

Ledger of work ported from `n8n-io/nod` into Mute. One row per upstream change, with the PR
that carries it, or the reason it is not here. The sync agent keeps this file current.

## Accepted

| Upstream | What it is | Here | State |
| --- | --- | --- | --- |
| #1753 (`5a47a304`) | Hot-path SQL indexes, a history search that picks matching ids first and takes neighbours with a LATERAL instead of a window function over the whole corpus, `/api/state` reading the active thread in one query | PR #405, `adopt/sql-indexes` | Open into `main`. Sync agent measured a two-word search returning 400 matches going from 324 ms to 108 ms on PostgreSQL 17.12, 20,000 messages and 2,000 turns, median of five runs. `ledger` tests 23/23, including one that runs EXPLAIN and asserts the index scans. |
| #1817 | `onSend` compression (brotli q4 / gzip 6 for JSON, JS and SVG over 1 KB, honouring `Accept-Encoding` and q values, skipping ranges and already-encoded replies, adding `Vary`), `/api/state` and the ledger running lookups in parallel, query changes in vault, memory, integrations and db, lazy PDF load, memoised `MessageBubble`, batched stream deltas | PR #406, `adopt/server-perf`, stacked on #405 | Open. Partial on purpose; see the omissions below. Compression measured on a 109 KB chat-shaped sample: 8.2 KB gzip, 7.1 KB brotli. |

## Left out of #1817 on purpose

| Surface | Why |
| --- | --- |
| Mute's chat page | Upstream's rewrite would silently drop task cards, the phone offer, the unread divider, approval and choice cards, and per-bubble retry. |
| Mute's schedules code | The ported version failed 3 of 38 of Mute's own schedules tests; the file was reverted and 38/38 pass again. |
| The artifact drawer | It depends on #1754, which is declined below. |

## Declined

| Upstream | Why |
| --- | --- |
| #1754 | Upstream's async-chunk work conflicts with Mute's composer as competing implementations of the same behaviour, and the composer is the surface the owner types into every day. Mute keeps its own composer. |

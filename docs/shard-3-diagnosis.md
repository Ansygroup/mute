# Shard 3: what is known about its intermittent failures

`check-shard (3/3)` runs 99 test files in **one** Node process, one file after another
(`.github/workflows/check.yml`, the `check-shard` job: `tsx --test --test-concurrency=1 ... $files`,
where `$files` comes from `tsx scripts/test-shard.ts --shard 3 --shards 3 --manifest`). Module state
therefore survives from one file to the next.

The job fails intermittently on main with a different test each time:

| run | date | failing test |
| --- | --- | --- |
| `48602446731` | 2026-12-10T17:19Z | `tests/free-tier-gateway.test.ts:555` |
| `48584076925` | 2026-12-10T15:44Z | `tests/approvals-application-cases.ts:119` |
| `48578944523` | 2026-12-10T15:20Z | `tests/approvals-application-cases.ts:119` |

The same run on `60c8a3dc` (pull request #650) failed at `tests/accounts.test.ts:2631`, an assertion
that a delivered model trace does not contain `4111`. That test passes 20 of 20 on `d611c7cb` and 20 of
20 on `60c8a3dc` when run alone, and `tests/accounts.test.ts` passes 160 of 160 on its own.

## What was measured

A probe in `/tmp` (not in the repository) imports each file into a process with `node:test`'s `run()`,
then compares `process.env` and `Object.keys(globalThis)` before and after it.

Result over the shard's file list: **no file changed an environment variable and no file added a global.**
The first version of the probe also compared open handles, but every file showed `ChildProcess,Socket`
afterwards, which is the test runner's own machinery, so that comparison is not evidence and was dropped.

## Hypotheses still open

1. Module-level state that is not an environment variable: caches, in-memory stores, counters held in a
   module that the next file reuses.
2. A timer or a background promise started by one file that fires while a later file runs.
3. A server or socket left listening that a later file's request reaches.
4. Order-dependent data: a shared fixture directory or database row that one file leaves in a state the
   next file does not expect.

None of these is proven. The next step is a probe that snapshots module-level state, not the process
environment, or a reproduction that runs the shard with one file excluded at a time.

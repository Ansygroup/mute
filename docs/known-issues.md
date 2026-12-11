# Known issues

Failures we have seen, with the exact text and the measurements that go with them, so a sighting is recognised in a second instead of being diagnosed from the start. Every entry says what was measured and what was not.

## A test file's process dies at startup on Node 24.22.3

**Fingerprint.** The runner prints a native assertion before the file's own output, and the file is reported failed with no named subtest:

```
node[5911]: void node::InternalCallbackScope::Close() at ../src/api/callback.cc:165
#  Assertion failed: (env_->execution_async_id()) == (0)
```

followed by `✖ tests/local-voice.test.ts (1776.295382ms)`. The file's duration covers about 180 ms of loading and setup, not a test.

**Seen.** Twice, both on a GitHub runner with Node **24.22.3**: job `148698743627` (`check-shard (3/3)` for `8f8c3b596`) and job `148700701599` (`check-shard (3/3)` for `25895d1b`). The first occurrence crashed the same file on a different pull request, so it is not tied to one change.

**What was measured on 2026-12-09, and what was not.**

| Condition                                                                                          | Result                                                                                                                                             |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node 24.22.3, `tests/local-voice.test.ts` alone, 30 runs                                           | 0 crashes                                                                                                                                          |
| Node 24.11.0, same file, 30 runs                                                                   | 0 crashes                                                                                                                                          |
| Node 24.22.3, `tests/local-voice-runtime.test.ts` alone, 15 runs                                   | 0 crashes                                                                                                                                          |
| Node 24.22.3, both files with `--test-concurrency=1 --test-timeout=120000`, 10 runs                | 0 crashes                                                                                                                                          |
| Node 24.22.3, the whole `check-shard 3` file list at `25895d1b` (84 files, the same flags CI uses) | 0 crashes; 638 tests passed, 1 unrelated failure (`a browser that will not close is killed with its process groups`, no browser in that container) |

**Not established.** The cause. The assertion is Node's, raised while a scope closes with an async callback still pending, so it points at a handle that outlives the test rather than at a test. Nothing here reproduces it, so no fix is claimed and no Node version is pinned for it.

**If it happens again.** Open the shard's job log and take the file the runner names plus the timestamps of the assertion and the file's start. Do not retry it away and do not pin the Node version: a green run from either would hide the cause instead of finding it. The shard file list is size-balanced (`scripts/test-shard.ts`), so it moves when a test file's size changes; regenerate the list from the commit that failed before trying to reproduce it.

## A shard 3 test fails intermittently on a test that passes alone

**Fingerprint.** One test in `check-shard (3/3)` fails, and the test it picks changes from run to run. The same test passes when it is run on its own and passes when its whole file is run on its own.

**Seen.** Three runs on main: `48602446731` failed at `tests/free-tier-gateway.test.ts:555`, and `48584076925` and `48578944523` failed at `tests/approvals-application-cases.ts:119`. One run on `60c8a3dc` (pull request #650) failed at `tests/accounts.test.ts:2631` with `AssertionError: 4111`, a privacy assertion that a delivered model trace does not contain a card number. In the two main runs above that reached it, that same test passed (`✔ 437.065202ms`, `✔ 441.541788ms`).

**What was measured.**

| Condition                                                                                                | Result                                       |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `tests/accounts.test.ts` trace test alone on `d611c7cb`, 20 runs                                         | 20 passed                                    |
| same test alone on `60c8a3dc`, 20 runs                                                                   | 20 passed                                    |
| `tests/accounts.test.ts` whole file on `d611c7cb`, `CI_TIMEOUT_MULT=3`                                   | 160 passed, 0 failed, 11.8 s                 |
| probe over the shard's file list: `process.env` and `Object.keys(globalThis)` before and after each file | no file changed a variable or added a global |

The shard runs its files in **one** Node process, one after another: the `check-shard` job in `.github/workflows/check.yml` runs `tsx --test --test-concurrency=1 ... $files`, and `$files` is the manifest from `tsx scripts/test-shard.ts --shard N --shards 3 --manifest` (99 files for shard 3 at `4979c29f`). Module state therefore survives from file to file, which is the one structural difference between the shard and a single-file run.

**Not established.** The cause. Four hypotheses stay open and unproven: module-level caches or stores reused by a later file; a timer or background promise started by one file that fires during a later one; a server or socket left listening that a later file reaches; order-dependent fixture or database state. The open-handle comparison in the probe was dropped as evidence because every file shows the runner's own `ChildProcess,Socket` afterwards.

**If it happens again.** Record the file and the assertion message, then check whether that test passes alone and whether its whole file passes alone. Do not retry it away, and do not treat one green run as a fix: the failing test changes between runs.

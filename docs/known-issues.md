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

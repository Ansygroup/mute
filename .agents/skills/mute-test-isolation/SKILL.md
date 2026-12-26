---
name: mute-test-isolation
description: Leave no shared state behind in a test file. Use when a case touches a queue, a worker, a pool, a timer, a database row or a module the next case reuses.
---

# Test isolation

A case must not leave shared state behind. Teardown runs on failure as well as success. A case that
passes alone and hangs in the file is a leak forward, not a flake.

## The leak that found us

`tests/thread.test.ts` starts its consumers once, at the worker-start subtest: `initializeThreads`
creates the queue but registers no worker, and the consumers come from `createApplication`, which
this file does not use. A new case placed above that point submitted a turn before any worker
existed, so its turn sat queued with nothing to run it, and the worker-start subtest after it found a
stray turn and failed on which turn was first. The case was right; its position was the cause. It
moved, unchanged, to just after the worker-start subtest (`8c8713616`).

The same file held a case that asserted on a prompt and walked away from a live turn: the prompt is
built before the turn settles, so the case left work running behind it (`b58c4de50`). Waiting for
the row to reach a terminal state was the fix, and it was committed although the file's result did
not change, because a case that leaves live work behind is what the next reader has to re-find.

## What a case can leave behind

A queued turn, a worker, an armed timer, a row, an open pool, a temporary schema, a module-level
singleton. Name what yours leaves, then settle or cancel it in teardown that runs on both paths.

## How to check you followed it

- Run the case alone, then the whole file. A hang at the queue's wait means a submit with no
  consumer; a failure in the case after yours means a stray turn.
- Run the file with your case moved to the top. Order dependence shows up as a different result.
- A fake clock must be disarmed as well as armed. A stub with only `setTimeout` leaves a real handle
  behind, and a settle that throws on the disarm is how a row stayed `running` by accident
  (`a4f466c15`).

## When the rule cannot be followed

A file whose consumers start once, for the whole file, fixes the order: the case belongs after that
point, and the commit says where and why. A case that must leave work running is not hidden: remove
it with the issue number (`69e959b9d`), or wait on the row and report the timeout.

Adapted from obra/superpowers (Jesse Vincent), MIT: test-driven-development.

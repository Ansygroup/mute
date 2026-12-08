# Daily repair loop

A loop that finds one defect a day in Mute and opens a fix for it. This page is the design and its
acceptance test; the smallest version runs without new code in this repository.

## Decisions

| Decision            | Value                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| Signal              | One: a check run on `main` that finished with a conclusion other than success.                        |
| Defects per round   | One.                                                                                                  |
| Attempts per defect | Two, then the defect is recorded and left alone.                                                      |
| Rounds per day      | Three at most.                                                                                        |
| Fingerprint         | Locked for 7 days: the same job, test name and failure line is not picked up again inside the window. |
| Scope               | A branch and a pull request. Never a push to `main`, never a merge.                                   |
| Rollback            | None. A fix that turns out wrong is the next round's defect.                                          |
| Paid work           | None. No paid model, no paid service.                                                                 |

## State between rounds

Any state the loop needs between rounds lives in this repository or on GitHub, never in a local
file: the machine that runs the loop is rebuilt and loses it. The 7-day fingerprint lock is
therefore a pull request that carries the fingerprint in its title or body, read back through the
API, not a file the loop writes and hopes to find again.

## Who runs it

A scheduled task agent with this repository checked out and the owner's token. It reads check runs
from the API, reproduces the failure, runs the gates that match the files it changes, pushes a
branch and opens a pull request. The owner reads the report and merges. The loop never merges.

## What counts as a signal

Exactly one: a completed check run on `main` whose conclusion is `failure`, `timed_out` or
`cancelled`. Nothing else counts:

- a red check on a pull request branch is the author's work in progress;
- a test that failed and then passed on the same commit is a runner problem, not a defect;
- an open issue, a code smell, a TODO, a slow endpoint or a missing test is not a signal.

One signal because it is measured, binary and already exists. Every extra signal is a judgement
call the loop cannot defend, and a loop that guesses is worse than one that waits.

## What a round does

1. Read the failing check run, its job log and the failing test or command.
2. Build the fingerprint: workflow, job, test name and the first line of the failure.
3. Stop before touching anything if the fingerprint is inside its 7-day window, if an open pull
   request already addresses it, if the fix needs a decision the owner has not made, or if the
   failure sits in a paid or external service.
4. Reproduce the failure locally. If it does not reproduce, record that and stop. A failure that
   does not reproduce is information about the runner, not a defect to patch.
5. Fix it on a branch. Two attempts at most, one reason per pull request.
6. Open a pull request with the evidence: the failing job id, the local reproduction, the gates
   that ran, and what changed. No merge.
7. Lock the fingerprint for 7 days, and report the round.

## What stops it

- Two failed attempts on the same defect.
- Three rounds in one day.
- A fingerprint inside its window.
- A fix that would need a paid service, a real account or mailbox, a decision the owner has not
  made, a deleted or weakened test, or a direct change to `main`.
- Gates that cannot run where the loop runs, such as a database or browser it does not have.
  Record that and stop instead of opening a pull request nobody verified.

## How we know it works

Each round reports four numbers: defects found, pull requests opened, pull requests merged, and
false picks (a pull request closed because the failure was not a defect). A month with no merged
pull request means the loop is not working, whatever it reports about itself.

The loop is working when most rounds end in a merged pull request, false picks are rare and named,
and the time from the signal to the pull request stays inside a day.

### The detector

The detector is the part that can go blind without saying so, so every round reports what it read:
the head sha of `main`, how many check runs it found on that sha, and each conclusion. A read that
fails, or a head commit with no check runs at all, is a detector failure and is reported as one; it
never counts as green. A heartbeat that stops moving, the same sha with no new read, is how we find
out the detector stopped looking.

## Out of scope for this version

More signals, more than one defect per round, self-merging, and any automatic rollback. Each of
those needs its own evidence that the smaller loop holds.

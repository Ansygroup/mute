# delegate-code

Handing one bounded coding task to an installed coding CLI, then reviewing what it changed before anything is committed.

## Inputs

`delegateCode` takes a repository root, a brief, one implementer (`claude` or `codex`), an optional
read-only flag, an optional list of gate commands, and an optional timeout. `landCode` takes the
reviewed worktree, a branch name and a commit message.

## Outputs

A review package: exit code, the implementer's final message, duration, the files it touched, a diff
that also carries the contents of untracked files, whether it created a commit, a read-only violation
flag, the gate results, and the worktree path. `landCode` returns the new branch and its commit.

## Rules

- Every run happens in its own `git worktree` at `HEAD`; the owner's branch never moves.
- The brief arrives on the implementer's stdin. The implementer is told not to commit.
- The implementer never lands work: `landCode` is a separate call, and the caller shows the reviewed
  diff before it runs.
- Gates are the project's own commands, run by us in the final tree, never taken from the
  implementer's report.
- A worktree with changes is kept for review; a clean one is removed.

## Rejections

- An unknown implementer, a missing CLI, or a worktree that cannot be created fails before any run.
- A commit created by the implementer is reported (`commitDetected`) and fails the review.
- A read-only run that changes the tree is a violation.
- A run past its limit is marked timed out and its tree is discarded.
- `landCode` refuses when there is nothing staged, or when the branch or commit fails.

## Measurement

6 tests green in `tests/delegate-code.test.ts` against a fixture CLI in a temporary repository: diff
and untracked capture, commit detection, read-only tripwire, timeout, worktree isolation, and land on
its own branch. The owner branch SHA is unchanged in every delegation test.

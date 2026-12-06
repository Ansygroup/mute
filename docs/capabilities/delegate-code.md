# delegate-code

Handing one bounded coding task to an installed coding CLI, then reviewing what it changed before anything is committed.

## Inputs

The `delegate_code` tool takes `repo` (an absolute path), a brief, one implementer (`claude` or
`codex`), an optional `read_only` flag, up to eight gate commands, and an optional timeout in
minutes. The `delegate_land` tool takes the reviewed worktree and a commit message.

At the engine level, `delegateCode` takes the repository root, brief, implementer, read-only flag,
gate commands and timeout; `landCode` takes the reviewed worktree, a branch name and a message.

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
- `delegate_land` asks the owner first and commits nothing on that call; it commits only when the
  runtime resumes after the owner answered.
- `landCode` refuses when there is nothing staged, or when the branch or commit fails.

## Measurement

11 tests green across `tests/delegate-code.test.ts` (6) and `tests/delegate-tools.test.ts` (5): diff
and untracked capture, commit detection, read-only tripwire, timeout, worktree isolation, land on its
own branch, the tool never landing on the run call, the owner being asked before a commit, a refused
approval leaving the tree untouched, a commit that fails after approval claiming nothing, and the
tools being absent when the runtime has no delegation. The owner branch SHA is unchanged in every
delegation test.

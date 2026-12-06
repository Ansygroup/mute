# Supervision

The server is one long-running process, and the local start path used to end with it: when the
process exited, the wrapper exited too, and a container that stopped answering stayed up because
Docker's restart policy acts on exits, not on health. This capability keeps that process alive
within a bound.

## Inputs

- One command and its arguments, and the environment to run it with.
- Optionally a health probe: port, path, headers, timeout, interval, the number of consecutive
  failures that counts, and the grace period after each start.

## Outputs

- `done`: `{ reason: 'stopped' | 'gave-up', restarts }`, resolved once.
- `restarts`: how many times the process has been started again so far.
- `stop()`: stops the process and resolves when it has exited.

## Rules

- A process that exits is started again after a backoff of 500 ms, 1 s, 2 s, 5 s, then 10 s.
- At most `restartLimit` restarts happen inside `windowMs`; the next stop gives up and resolves
  `gave-up`. This is what stops a broken start from looping.
- Health failures are counted only after the startup grace, so a slow start is not a failure. Any
  successful probe resets the count.
- Reaching the failure count stops the process with `SIGTERM` and `SIGKILL` after the grace, and
  the exit that follows is restarted like any other.
- A process that answers its probe is never restarted.
- `stop()` sends `SIGTERM`, waits for the exit, and resolves `stopped`. A second call resolves at
  once.

## Rejections

- Running the file with no command prints its usage and exits with code 2.
- A command that cannot be spawned is treated as an exit and counted as a restart, so a missing
  binary gives up instead of hanging with no child.
- Giving up exits non-zero, so the container's restart policy, not the supervisor, decides what
  happens next.

## Measurement

Before: 0 restarts after a crash in the local path, because the wrapper exited with its child, and
0 restarts on a hung container, because a restart policy does not act on an unhealthy container.
After: 3 tests in `tests/supervision.test.ts` run real child processes: a child that exits is
started again and gives up at 3 starts with a limit of 2, a child that stops answering is
restarted, and a child that answers is left alone and stopped on request. The same supervisor is
the self-host image's command, so the container restarts the server process rather than waiting on
a policy that never fires.

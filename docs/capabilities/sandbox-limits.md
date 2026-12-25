# Per-task sandbox limits

A task agent runs inside the same workspace sandbox as the main agent: the system is read-only,
the network is off, and the whole workspace is writable. That is the right default for the owner,
and it is too much for a task that only needs to write one folder and read a file. This capability
makes the three limits explicit per task: which folders stay writable, whether the network is
reachable, and how long a command may run.

Two of the four limits already existed before this change and are not rebuilt here: the tool
allowlist (`taskToolAllowed` in `src/runtime/tools.ts`) and the per-task budget of 200 tool calls
and 60 minutes (`src/runtime/task-budget.ts`).

## Inputs

- The tool names a task declared, as `taskContext.tools` already carries them.
- Optional paths: workspace-relative folders the task may write, and an optional seconds limit.

## Outputs

- `TaskLimits`: `network`, `paths` and an optional `seconds`, from `src/shared/task-limits.ts`.
- The sandbox environment: `MUTE_SANDBOX_PATHS`, `MUTE_SANDBOX_NETWORK` and `MUTE_SANDBOX_SECONDS`,
  read by `src/server/sandbox/sandbox-run.sh`.

## Rules

- A task that declares no tool list keeps today's sandbox, network included. The limit only
  applies when the task says what it needs.
- A task's box has a network only when it declared a tool that both runs in the box and reaches
  out from it. The two facts live in `src/shared/tool-classification.ts` (`network` and `box`), and
  `boxNetworkTools` is the intersection. A tool that reaches out from the server (`browser`,
  `browser_run`, `sign_in`, `apps`, `computer`, `flights`, `web_search`, `fetch_content`,
  `get_search_content`, `source_check`, `codemode`) asks for nothing inside the box, so declaring
  one no longer attaches the box to the network. No registered tool is both today, so a task with
  a declared list runs with its box offline; that is the recorded decision until a proxy on a unix
  socket in the workspace can be the box's one route out.
- With `MUTE_SANDBOX_PATHS` set, the workspace is mounted read-only and only the listed folders are
  bound back writable. Unset means the whole workspace stays writable. This narrowing is built and
  tested, but as of today no runtime caller sets a task's paths, so it is inactive: every task's
  folder stays fully writable in its container. That is recorded as an open gap until a caller opts
  in.
- A path outside the workspace, or one containing `..`, is refused before the command starts.
- `MUTE_SANDBOX_SECONDS` wraps the command in `timeout -k 5`, so the limit is enforced by the
  sandbox and not only by the caller.
- The seconds value must be a whole number; anything else is refused before the command starts.

## Rejections

- An absolute path or a `..` segment in `MUTE_SANDBOX_PATHS` stops the run with status 2.
- A non-numeric `MUTE_SANDBOX_SECONDS` stops the run with status 2.
- A command that hits its seconds limit exits 124 and does not reach its later steps.

## Measurement

Before: `sandbox-run.sh` had 2 tests, both about the default sandbox (writes persist, system is
read-only, network off), and no way to narrow a task's reach.

After: 6 tests in `tests/sandbox-limits.test.ts` run real bwrap and check the effect: a write
outside the listed folder is blocked while a write inside it lands, a `../` path is refused with
status 2, a TCP connect to a local listener fails with the network off and succeeds with
`MUTE_SANDBOX_NETWORK=1`, a `sleep 20` command is killed at 1 second with exit 124 and never
prints its last line, a non-numeric seconds value is refused, and the default still writes to the
workspace root. One more runs a listener on the host's loopback and connects from inside the box
with the environment each declared list produces: `bash` alone is blocked, and so is `bash` plus
any tool that reaches out from the server, while the same box reaches the listener when the
environment asks for the network. The policy test adds the environment mapping: a task declaring
only `read_source` and `files` gets `MUTE_SANDBOX_NETWORK=0`, a browsing task gets paths and
seconds and still `MUTE_SANDBOX_NETWORK=0`, and only a task that declared no list gets `1`.

Wired: every exec a task session runs now carries the environment its declared tools allow.
`src/runtime/index.ts` builds it once from `taskSandbox(context.taskContext.tools)`, and
`src/providers/docker/index.ts` passes `WorkspaceExecOptions.environment` into the container
command, so the variables reach the process that runs the command instead of stopping at the
provider. A declared seconds limit also caps the command timeout, so it holds even where the
script is not the runner. Before this, `taskLimits` and `sandboxEnvironment` had no caller.

Not proven: the docker provider runs one container per thread and execs into it. A task cannot
narrow that container's network or mounts from inside, so `MUTE_SANDBOX_NETWORK` and
`MUTE_SANDBOX_PATHS` are carried as environment only, and the container keeps its own network and
writable root. Folder limits are therefore passed by a caller that opts in, not by the runtime
default, and closing the network gap needs a container per task (or a per-task `--network none`
launch).

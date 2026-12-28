# A container per task

Today the whole installation shares one workspace container, `mute-workspace`, started by
`compose.yaml` with `command: ['sleep', 'infinity']`, and every thread and every task execs into it.
A thread's tasks therefore share one network namespace and one writable root filesystem. The
per-task limits added in #171 (`src/shared/task-limits.ts`) reached that container as environment
variables only, and nothing inside the container enforced them: `MUTE_SANDBOX_NETWORK=0` was a value
a command could read, not a rule the kernel applied. `src/server/sandbox/sandbox-run.sh` does
enforce those limits with bubblewrap, but nothing in `src/` calls it.

This capability closes that gap at the layer that can: one container per task, launched with the
network already off and the filesystem already mounted the way the task is allowed to use it. The
container is the boundary, so nothing inside it has to be trusted to respect one.

The owner's own thread keeps the existing shared container. This changes the path a task runs on,
not the path the main agent runs on, and `MUTE_TASK_CONTAINERS=off` keeps the old path available.

## Inputs

- `threadId` and `taskId`, both validated by `threadIdentity` (`src/ports/thread-identity.ts`).
- The task's `TaskLimits` from `src/shared/task-limits.ts`: `network`, `paths` and an optional
  `seconds`, carried on `WorkspaceTask` in `src/ports/computer.ts`.
- Configuration: the workspace image (`mute-local-workspace`), the tools volume
  (`mute-local_workspace-tools`), the docker network a networked task joins (`mute-local_default`),
  the memory and CPU budget the deployment gives its workspace (`MUTE_WORKSPACE_MEMORY`,
  `MUTE_WORKSPACE_CPUS`), and the host workspace root (`${MUTE_DATA_ROOT}/workspaces`).
  `WORKSPACE_IMAGE`, `WORKSPACE_TOOLS_VOLUME` and `WORKSPACE_NETWORK` override the first three.
- The host clock, passed in, so the plan is deterministic and testable.

## Outputs

- `TaskContainerPlan` from `src/shared/container-per-task.ts`: name, labels, mounts, network mode,
  workdir, environment, host folders to create, and the full `docker run` argv.
- The container itself, started by `src/providers/docker/task-containers.ts` and recorded as live
  until it is removed.
- `WorkspaceSession.endTask()` returns `drained` when the task's last exec stopped inside the drain
  window, `forced` when it did not, and `closed` when the task had already ended. The container is
  gone in every case.

## Rules

1. One container per task, named `mute-task-<thread>-<task>-<hash8>`, where the hash is
   `sha256(threadId, taskId)` cut to eight hex characters. Two tasks in one thread never share a
   container, and the same task always resolves to the same name.
2. The network is decided at launch, not by environment. A task whose `TaskLimits.network` is false
   is started with `--network none`; a task that declares a network tool is started on the
   configured docker network. Changing the declared tools replaces the container; a running
   container is never widened.
3. The limits also travel as container environment, so the bubblewrap path and anything reading them
   agree with the launch: `-e MUTE_SANDBOX_NETWORK=1|0`, `-e MUTE_SANDBOX_PATHS=<folders>` when the
   task declares paths, and `-e MUTE_SANDBOX_SECONDS=<seconds>` when it declares a limit. A declared
   seconds limit is also enforced inside the container, not only carried: the workspace supervisor
   wraps the command in `timeout -k 5 <seconds>`, so the cap holds even when the caller's own
   timeout is wider.
4. The root filesystem is read-only (`--read-only`), capabilities are dropped (`--cap-drop ALL`),
   `no-new-privileges` is set, and `/tmp` and `/run` are tmpfs. Only these paths are writable: the
   task's own folder (`/workspace/<thread>/tasks/<task>/`), the thread's `shared` folder, and the
   task's own home at `/home/task`.
5. The tools volume is mounted read-only at `/home/node` in every task container. A task that
   installs a CLI installs it into its own home (`HOME=/home/task`, `NPM_CONFIG_PREFIX`,
   `PIPX_HOME`, `PIPX_BIN_DIR` and `PATH` all point there), so one task cannot change the tools
   another task runs.
6. Everything else under the thread workspace is bind-mounted read-only, so a task cannot write to
   another task's folder, to the thread root, or to a file the owner put there. Read-only is not
   absent: a task can read a sibling task's folder and the thread root, because a task usually needs
   the owner's inputs that sit in the thread root. The boundary this capability carries is write
   access, the network and the owner, not sight.
7. When a task declares `paths`, its folder is mounted read-only and only the listed folders are
   bound back writable, one level at a time, the same rule `sandbox-run.sh` applies. A path that is
   absolute, contains `..`, or names a file rather than a folder is refused before the container
   starts.
8. A task that declares no tools at all (`[]`) is not a special case: it gets a container with
   `--network none`, its own folder, and no browser or computer session. It can still run shell
   commands, so it still gets a container. Only a task whose tools are unknown (`undefined`) keeps
   the previous default, network included, because the runtime cannot prove what it needs.
9. The container is created when the task's first exec is requested, not when the task is created,
   and it is reused for every exec in that task while its limits stay the same. If docker reports
   that the container is gone, it is created again and the exec is retried once, without running the
   process-recovery path that assumes a container to inspect.
10. Teardown is ordered: abort the task's signal, wait for the in-flight exec to stop (drain window,
    default eight seconds), then `docker rm -f`. An exec that outlives the drain window is reported
    as forced and the container is still removed. After teardown, further execs for that task are
    refused with "This task has ended." and no docker call is made.
11. Containers carry the labels `mute.task`, `mute.thread`, `mute.limits`, `mute.network` and
    `mute.created`. Startup runs one sweep that removes labelled task containers older than six
    hours and any task container with no readable creation time, so a crash does not leave them
    behind. A sweep failure is logged and does not stop startup.
12. The sweep assumes one Mute process owns the docker daemon, and it says so here because the
    assumption is what makes removing an unreadable container safe. A container whose `mute.created`
    label cannot be read is removed on sight, which is only correct while no other process is
    starting task containers on that daemon. Two Mute processes sharing one daemon can have one
    process's sweep remove a container the other just started, in the moment before its label reads
    back. Running two installations against one daemon is outside what this capability supports.
13. `MUTE_TASK_CONTAINERS=off` builds no task containers at all and leaves the provider on the shared
    container, so the change can be turned off without a revert.

## Rejections

- An invalid thread or task identifier is refused before any docker call.
- A `paths` entry that leaves the task folder is refused with
  "A sandbox path must stay inside the task workspace: <path>".
- A `docker run` that exits non-zero is reported as "Mute could not start this task's container:
  <docker's message>" and the container is not recorded as live.
- An exec for a task whose container is gone is retried once against a fresh container; if that
  fails, the failure is reported rather than retried again.
- An exec after the task ended fails with "This task has ended." instead of starting a new container.
- A `docker rm` failure other than "no such container" is reported, so a container that survives
  teardown is visible instead of silent.

## Measurement

Before: 0 tests. The isolation this capability promises was tested nowhere, because there was
nothing to test: the runtime never started a container, it exec'd into the one `compose.yaml`
started, and the two modules from the first cut of this work had no importer.

After: 29 tests in `tests/container-per-task.test.ts` and `tests/container-per-task-wiring.test.ts`
that need no docker, and 7 in `tests/container-per-task-docker.test.ts` that need it and skip unless
`MUTE_DOCKER_TESTS=1` is set. The seconds enforcement itself is covered without docker: a test in
`tests/sandbox.test.ts` runs a `sleep 20` through the real supervisor with a one-second limit and
expects exit 124. Four of the 27 hold the wiring by name: the runtime asks for a task
workspace with the task's id and limits, the runtime ends that workspace whether the turn succeeds or
fails, the task-container adapters build containers and start the boot sweep, and
`MUTE_TASK_CONTAINERS=off` builds nothing and starts no sweep. The adapter tests use a fake docker run;
nothing proves that `src/server/composition.ts` passes the adapters to the docker provider. The 27 cover the plan (name, network mode, mount table, read-only
root, workdir, the `-e` flags, the read-only tools volume, the writable task home), the refusals,
container reuse and replacement, the launch failure message, teardown order, forced teardown, the
sweep and its failure log, the `MUTE_TASK_CONTAINERS=off` fallback, and the wiring itself: a task
exec lands in `mute-task-…` with the task workdir, a container that is gone is created again and the
exec retried, and an ended task refuses more work. The 7 that need docker cover the effects a plan
cannot prove: a quiet task cannot open a TCP connection or resolve a name, a browsing task can,
`/etc` and the thread root refuse writes while the task folder, `shared` and `/home/task` accept
them, a `paths` limit narrows that further, an in-flight `sleep 300` stops when the task ends, the
container is gone afterwards, and the sweep clears a container left behind by a crash.

Cold start: unmeasured in this change, because the machine that wrote it has no docker daemon. The
budget is 2,000 ms from the first exec request to a completed `true` inside the new container on the
reference machine. Every run of the docker suite prints what it measured, as
`cold start <n> ms, budget 5000 ms`, so a green run carries its own number, and the assertion fails
with the measured value when it goes past 5,000 ms. The expectation, not the measurement, is 600 to
1,200 ms with the image already on disk. A cold image pull is out of scope:
`compose.yaml` builds the image before Mute starts.

Not run here, and therefore not claimed: the repository's own typecheck (`bun check --no-script`),
`oxlint`, and the docker suite. `node scripts/capability-check.mjs`,
`node scripts/check-architecture.mjs`, `prettier --check` and `tsc --strict --noEmit` on the changed
modules pass; the first full run of the two lint tools is CI's.

## What stays not true after this

- This paragraph used to say CI does not run the docker suite, because nothing set
  `MUTE_DOCKER_TESTS`. That stopped being true: `.github/workflows/first-run.yml:170` sets it to 1,
  runs the seven isolation cases on every pull request that touches `src/**`, and fails the job on
  any skip. The gap this paragraph described is closed, and it is closed the way it was meant to be:
  the isolation cases run last in that job, after the app has launched and the first run has been
  driven in a browser, and run 415 on main at 09:01Z today passed all sixteen steps - the browser
  walk green at step 9 and the seven isolation cases green at step 13, in the same job.
- The runtime passes `taskLimits(tools)` without `paths`, so a task's whole folder is writable in
  its container. The narrowing in rule 7 is built and tested in the plan, but no caller sets it yet.
- Installed CLIs land in the task's own home and disappear with the container, which is the price of
  a read-only tools volume: a task that installs something pays for it again next time.
- The task container still runs as uid 1000 with the image's tools; a kernel bug in the container
  runtime is outside what a container can promise.
- The owner's thread keeps the shared container, so this isolation applies to tasks only.
- A task can read, not write, a sibling task's folder in the same thread. That is the read-only
  thread mount doing its job, and it is deliberate: a task usually needs the owner's inputs that
  sit in the thread root, and the boundaries that carry the promise are write access, the network
  and the owner.
- The self-hosted deployment runs with `MUTE_TASK_CONTAINERS=off`, so its tasks keep the shared
  workspace. Its runtime proxy allows only exec into the two containers it names and refuses
  `POST /containers/create`, and a task container's mounts name paths inside the server container
  that the host daemon cannot see. Turning the capability on there needs both, and neither is a
  configuration change.
- Memory and CPU per task are the deployment's workspace budget, read from `MUTE_WORKSPACE_MEMORY`
  and `MUTE_WORKSPACE_CPUS`, the same values compose gives the shared workspace, because a task
  container replaces that workspace for the work it runs. A deployment that declares neither gets
  1 GB and 2 CPUs, the smallest workspace budget these docs list, so a task never claims more than
  the container it replaced; it can still claim less than the host has, and concurrent tasks are
  capped one by one rather than added up.

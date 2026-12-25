---
title: What isolation covers
description: The sandbox guarantees Mute holds today, the assumptions they rest on, where they stop, and which parts are tested rather than proved.
sidebar:
  order: 14
---

Mute's isolation claim is narrow and specific: a task cannot change another task's work, and nothing the model runs can reach the owner's keys. This page states that claim the way the code enforces it. Each line names the file it comes from, so a reader can check it, and the last section separates what a test proves from what is only true by reading the code.

## The containers

| container     | runs as                        | writable                                                             | network                                             |
| ------------- | ------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------- |
| the workspace | the image's `node` user        | the owner's data root, and the tools volume at `/home/node`          | the compose network, through `workspace-network`    |
| a task        | the host process's uid and gid | the task's own folder, the thread's `shared` folder, the task's home | none, unless the task declares a tool that needs it |
| the browser   | the image's `node` user        | nothing on the root filesystem; its profile volume                   | its own network, public addresses only              |

The owner's own thread runs in the one workspace container, shared by all their threads. A task gets a container of its own, created when its first command runs and removed when the task ends (`src/shared/container-per-task.ts`, `src/providers/docker/task-containers.ts`). The browser is a separate container with no mount shared with the workspace (`compose.yaml`).

## What holds

A task container:

- is named `mute-task-<thread>-<task>-<hash8>`, so two tasks in one thread never share one, and the same task always resolves to the same name;
- decides its network at launch: `--network none` unless the task declares a tool that needs the network, and a running container is never widened - a change replaces it;
- runs with a read-only root, every capability dropped, `no-new-privileges`, `/tmp` and `/run` as tmpfs, a pids limit, and the memory and CPU the deployment gives its workspace;
- can write only the task's own folder, the thread's `shared` folder and the task's home; the rest of the thread is mounted read-only, and the tools volume is read-only;
- runs as the host process's uid and gid, so the folders the server created with mode 0700 are the ones it can write;
- ends in order: abort the task's signal, wait up to eight seconds for the command in flight, then `docker rm -f`. A command that outlives the drain is reported and the container is removed anyway; after that, an exec is refused;
- is swept at startup if it is older than six hours or if its creation time cannot be read.

No container receives a provider key, the owner access key, a vault value, the docker socket or the owner's home folder. The workspace container is given no environment at all in `compose.yaml`, and a task container gets only the fixed set the plan builds (`MUTE_SANDBOX_*`, `HOME`, `PATH` and the tool directories).

The browser checks the address of every connection as it opens and drops any proxy for a web tool (`src/providers/agent-browser/network.ts`, `src/shared/public-address.ts`).

A self-hosted server reaches docker through a proxy that allows exec into the two containers it names and nothing else (`deployment/self-host/docker-proxy.mjs`). A connected command-line tool runs as its own user with a clean environment and its own sealed install (`src/providers/docker/command.ts`).

## What it assumes

- The docker daemon and the container runtime are trusted. A hostile daemon sees everything inside every container.
- One Mute process owns the daemon. The sweep removes a labelled container whose creation time it cannot read, which is only safe while no other process is starting containers there.
- The kernel and the host's file permissions behave as configured. The task container runs as the host's uid; where that uid cannot write a folder, the task fails rather than the boundary widening.
- The host's network is the only way out. A proxy or VPN on the host changes what a networked task can reach.
- The browser's address check is a lookup hook and an address test inside the daemon, not a kernel rule.

## Where it stops

- A kernel or container-runtime escape is outside the boundary.
- A task that declares a network tool joins the compose network, and the database container is on that network too: a networked task can reach it, and the database's credentials are the only thing in the way.
- Memory and CPU per task are caps, not reservations. Several tasks can add up past what the host has, and no per-task disk quota exists.
- A task can read, not write, a sibling task's folder in the same thread. The thread root is mounted read-only on purpose, because a task usually needs the owner's inputs that sit there.
- The owner's own work shares one container across all their threads.
- On a self-hosted install, tasks run in that shared container: per-task isolation is off there (`deployment/self-host/compose.yaml`).
- The public-address rule covers the browser and the web tools. A networked task's own commands are not limited to public addresses.

## Tested, not proved

- In CI on every pull request that touches `src/**`: 17 plan cases and 19 wiring cases that need no daemon (`tests/container-per-task.test.ts`, `tests/container-per-task-wiring.test.ts`), and 7 cases against real containers in the first-run job (`.github/workflows/first-run.yml`), which fails on a skip rather than counting it as a pass.
- Those 7 prove the effects a plan cannot: a quiet task cannot open a TCP connection or resolve a name, a browsing task can, `/etc` and the thread root refuse writes while the task folder, `shared` and the home accept them, a `paths` limit narrows that further, a command in flight stops when the task ends, the container is gone afterwards, and the sweep clears one left by a crash.
- The supervisor was superseded by the container boundary. `src/server/sandbox/sandbox-run.sh` is not
  called by anything: no file in `src/` names it, no image installs it, and no build step copies
  it. Its 41 cases still run (`tests/sandbox.test.ts`, `tests/sandbox-limits.test.ts`,
  `tests/sandbox-run.test.ts`), including a one-second limit that ends a twenty-second command,
  and they test the earlier design rather than the boundary this page describes. Per-task
  isolation is the container, and where it is off is in Where it stops above.
- Only true by reading the code, with no test: that no key reaches a container, that the address check sees every connection the browser opens, and that six hours is the right age for the sweep.
- Not measured: cold start on a reference machine (the suite prints it and fails past five seconds), and per-task memory and CPU under load.

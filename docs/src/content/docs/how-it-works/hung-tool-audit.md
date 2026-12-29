---
title: 'Audit: a tool that hangs inside a live turn'
description: What already stops a hung tool today, and the gap that is left for a tool with no deadline of its own.
sidebar:
  order: 92
---

Status: **audit only**. Nothing on this page changes behaviour, and nothing was run to write it. Every file reference is to `main` at the time of writing.

This is the first half of item R1 in the [design for the development queue](/how-it-works/development-queue-design/). The second half is the fix, in its own change.

## 1. What already stops a hung tool

| Tool                           | What stops it                                                                                                                                               | Where                                                                   |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Shell command in the workspace | `timeout --verbose -k 5 <seconds>` around the command, 3540 s (59 minutes) by default, and the caller's own limit at `seconds + 30`                         | `src/providers/pi/sandbox.ts`                                           |
| Shell command output           | A 16 MB cap; the command fails with an error that names the limit and its value                                                                             | documented in [Sandbox and browser](/how-it-works/sandbox-and-browser/) |
| Browser action                 | Every browser command has a deadline of 60 s, or a wait's own timeout plus 30 s; a session that misses it has its browser process killed and its tab closed | documented in [Sandbox and browser](/how-it-works/sandbox-and-browser/) |
| Cloud browser lease            | The lease expires, and a lease with no browser command for a while is released                                                                              | the cloud browser lease, outside this repository                        |

So a shell command and a browser action cannot hang forever. Each one fails with a message that names the limit, which is what a report needs.

## 2. The gap

- **A tool with no deadline of its own.** An integration call or a model request that never answers holds the turn open. Nothing at the turn level notices that no progress has been made, so nothing stops it and nothing tells the owner.
- **No progress mark.** A live turn does not record its last successful step, so a turn that hangs cannot say where it stopped, which is the "last point reached" that a failure report needs (R6).
- **No turn-level notice.** The per-tool limits above fail one tool. When the tool is the whole turn's only work, the owner hears nothing until the process itself is restarted.

## 3. What the fix has to do

- A turn records its last successful step, so a report can name it.
- A turn with no progress for a set time is reported once, not once per check.
- The report names the tool, the limit and the last point reached, and needs nothing from the owner unless a decision is actually required.
- Local work keeps its place; an external action waits for the owner's approval again after the interruption (R4).

Numbers in the fix are targets, not measurements, until an eval measures them.

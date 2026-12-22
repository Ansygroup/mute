---
title: Capped lanes
description: How Mute limits browsers, live calls and model requests that run at the same time, using rows in its own database.
sidebar:
  order: 8
---

This page explains how Mute keeps parallel work inside fixed limits, such as one live phone call at a time.

The short version: each limited resource is a lane with a fixed number of slots. A turn takes a slot before it starts that kind of work and gives it back when it ends. The slots are rows in Mute's Postgres database, so no extra service is needed.

## The lanes

| Lane        | Default | Setting                       |
| ----------- | ------- | ----------------------------- |
| `browser`   | 2       | `MUTE_LANE_BROWSER_SLOTS`     |
| `live_call` | 1       | `MUTE_LANE_LIVE_CALLS`        |
| `model`     | 4       | `MUTE_LANE_MODEL_CONCURRENCY` |

Each setting must be a positive whole number. Mute refuses to start a lane with any other value.

## How a slot is taken and returned

```mermaid
flowchart LR
  turn[Turn]:::accent -- take a free slot --> slots[(lane_slots rows)]
  slots -- slot or none --> turn
  turn -- give it back --> slots
  slots -- NOTIFY --> waiting[Waiting turns]:::muted
  waiting -- try again --> slots
```

- Mute creates the `lane_slots` table and one row per slot when the lanes first start.
- A turn takes the lowest free slot with `SELECT … FOR UPDATE SKIP LOCKED`, so two turns never get the same slot and neither waits on the other's lock.
- A taken slot is a lease with an expiry time. Mute renews the lease while the work runs.
- When the work ends, fails or is stopped, Mute frees the slot and sends a Postgres `NOTIFY`. Turns waiting for that lane wake up and try again.
- If the Mute process stops without freeing a slot, the lease runs out (60 seconds by default) and the slot becomes free again. Waiting turns also check again every 2 seconds, so they notice an expired lease without a `NOTIFY`.
- A turn that is stopped while it waits stops waiting and takes no slot.

## What uses the lanes

The lanes are in `src/server/lanes.ts`. The server creates them at startup when it runs its background workers. Setups started without workers, such as some tests, run without lanes and behave as before.

| Lane        | Who takes a slot                                                                        | Held for                                            | When all slots are taken                         |
| ----------- | --------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------ |
| `model`     | Each agent request (`prompt`) of a chat turn, task or schedule                          | One agent request, including the tool steps it runs | Waits. Stopping the turn stops the wait.         |
| `browser`   | Each browser step that drives a page: `act`, `upload` and `download`                    | One step                                            | Waits. Stopping the step stops the wait.         |
| `live_call` | Each outbound call placed through `createVoiceCalls` when it is given the `lane` option | The whole call, until it ends                       | The call is not placed and comes back as `busy`. |

- The browser lane is the one place that caps browsers across turns. It counts steps that run at the same time, not open browser tabs, so an idle browser holds no slot.
- A call takes its `live_call` slot before it uses its one-time confirmation, so a busy line does not use up the confirmation. The slot is given back when the call ends, when dialing fails or when the call is refused.
- Memory, review and decision requests made outside an agent request don't take `model` slots.
- Taking and giving back a slot is two short queries on Mute's own database, well under a millisecond each on a local database.

## Nesting

Work that already holds a slot in a lane never asks for a second slot in the same lane. For example, a subagent started inside a turn runs on its parent's `model` slot. This means a turn can never wait on a slot that it holds itself.

Slots are always taken in the same order: `model` first, then `browser`. A browser step never asks for a model slot, so two turns can't each hold the slot the other one needs.

A live call doesn't wait for a free line. It is refused as `busy` instead, so a turn that holds a `model` slot never waits for the call line.

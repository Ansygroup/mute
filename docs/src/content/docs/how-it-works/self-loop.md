---
title: Loop guard
description: How Mute limits its own project loop, records what it does, and tells you when it stops or stalls.
sidebar:
  order: 11
---

This page explains the guard around the [project resume loop](/how-it-works/project-memory/#resuming-work): a daily limit, a stop after repeated failures, a record of every pass, and two kinds of message to you.

The guard exists only when `MUTE_PROJECT_RESUME=on`. With the switch off there is no guard, no table and no message.

## Limits

| Setting                       | Default | Range  | What it does                                                      |
| ----------------------------- | ------- | ------ | ----------------------------------------------------------------- |
| `MUTE_LOOP_MAX_TURNS_PER_DAY` | 24      | 1–1000 | Most items the loop starts in any 24 hours.                       |
| `MUTE_LOOP_MAX_FAILURES`      | 3       | 1–20   | Failed items in a row that stop the loop.                         |
| `MUTE_LOOP_HALT_HOURS`        | 6       | 1–72   | How long the loop stays stopped after repeated failures.          |
| `MUTE_LOOP_DIGEST_HOUR`       | 20      | 0–23   | Hour in your time zone after which the daily summary can be sent. |

A value that is not a whole number in its range uses the default. Mute reads all four once at startup.

- An item counts as failed when it ends as `blocked` with the reason `failed`. A finished item resets the count. Items that wait for you (`approval`, `money`, `secret`) neither count nor reset it.
- After the failures, the loop starts nothing until the halt time passes. It then tries one item. If that item fails too, it stops again.
- At the daily limit the loop starts nothing until older starts leave the 24-hour window.
- An item that is already `in_progress` is still checked while the loop is stopped, so a finished task is never missed.

## What is recorded

Every pass writes a `tick` row to `loop_events`. The loop also writes `started`, `finished`, `blocked`, `failed`, `halted`, `stalled` and `digest` rows. A row holds the time, the project and entry ID, and a short bounded detail. It never holds task text, titles or results. Rows older than 7 days are deleted when the daily summary runs. The table is created the first time the guard runs and is scoped to the owner. See `src/server/loop-guard.ts`.

## Messages to you

- **Stopped.** When the loop stops for failures or reaches its daily limit, Mute tells you once. It does not repeat the message for the same cause within 6 hours.
- **Stalled.** A timer checks every pass interval. When there has been no pass for more than twice the interval plus a minute, Mute tells you once and writes a `stalled` row. The next pass clears it. If the whole Mute process is down, nothing runs, so nothing is sent.
- **Daily summary.** After the digest hour, at most once a day, Mute sends counts for the last 24 hours: started, finished, failed and waiting on you. It sends nothing on a day with no activity.

Each message is written from counters by code, then delivered through a background turn that rephrases it in your language. That turn uses the same model and the same preparation limits as other background work.

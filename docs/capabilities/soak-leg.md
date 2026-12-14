# Soak harness

A long conversation against a live build, in four legs, recorded row by row so an interruption is a
row with a reason rather than a gap. The harness is the instrument, not the product: a leg that
measures nothing must not report success, which is the failure it exists to prevent.

## Inputs

- A running Mute, its base address and its auth token, a number of minutes and an interval between
  exchanges, and optionally the server log the leg was run beside.
- The thread the exchanges go to, read from `/api/state` as `threadId`.

## Outputs

- One JSON line per exchange: when it was sent, how long the answer took, the text, and the outcome.
- A verdict: `ok` when the leg made its planned exchanges and at least the answer floor of them
  answered, `invalid` when it made fewer than planned, `failed` when it made them and most failed.

## Rules

- A leg is judged by the exchanges it planned, never by whether the job exited 0.
- A provider quota refusal counts as blocked, not as a failed product, and only inside the turn it
  happened in.
- The leg picks the free tier first, through the same route the interface uses, so it measures the
  configuration the install actually has.

## Rejections

- Fewer exchanges than planned is an invalid measurement, and the message says the tool broke.
- An exchange with no answer inside the turn limit is recorded as a failed row with the time it
  waited, not dropped.

## Measurement

The leg of 2026-12-12 answered nothing for five hours and forty-five minutes and the job was green:
69 rows, every one failed, because the thread id was read from `state.thread.id`. The leg of
2026-12-14 made 69 planned exchanges and answered 33 of them, median 93,105 ms and p95 138,617 ms,
with 36 of the 69 rows the same canned notice rather than an answer.

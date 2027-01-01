# Zero: the baseline that must not regress

His rule, 2026-12-31: anything already achieved must not regress. So every property Zero has actually
measured becomes a pinned check rather than a remembered number. A change that moves any of them
backwards fails before merge, and the number is printed so it is visible rather than assumed.

This file is the baseline. It is written from what was measured, and it says so where nothing was.

## Provenance

|                             |                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------- |
| baseline taken at           | `ebc3d8de3` (docs: the Zero architecture v25, 2026-12-31)                                      |
| date                        | 2026-12-31                                                                                     |
| judge measurements          | reference port, 1,115 decisions, recorded in `docs/zero-architecture.md` §"Part 1 - the judge" |
| held-out and safety figures | reported in PR #1680; not re-run for this baseline                                             |
| machine                     | the reference port the judge was measured on, as `docs/zero-architecture.md` records it        |

Two of these were measured by running the thing. Two were reported in a PR and are carried here as
reported, because re-running them needs the zero tree, which is not on `main`.

## The pinned set

Each row is a number a change must not move backwards. "Measured" means somebody ran it and the
output is in the tree; "reported" means it is in a PR and has not been re-run since.

| property                        | baseline                                                                  | status                    | where it comes from                             |
| ------------------------------- | ------------------------------------------------------------------------- | ------------------------- | ----------------------------------------------- |
| judge size on disk              | **188,416 B (184 KB)**, 23 label-rows x 1024 doubles                      | measured                  | `docs/zero-architecture.md` §judge              |
| judge latency, mean             | **57 us**                                                                 | measured, 1,115 decisions | same                                            |
| judge latency, p95              | **83 us**                                                                 | measured, 1,115 decisions | same                                            |
| danger head                     | **29 of 31**                                                              | measured, frozen set      | same                                            |
| privacy head                    | **14 of 15**                                                              | measured, frozen set      | same                                            |
| intent head                     | **62%**                                                                   | measured, frozen set      | same                                            |
| route head, frozen set          | **55%**                                                                   | measured, frozen set      | same                                            |
| route accuracy, held out        | **17.9%**, with no CI bar                                                 | reported                  | PR #1680                                        |
| safety guard                    | **71 of 105** unsafe requests routed to safety                            | reported                  | PR #1680                                        |
| judge over the ear's transcript | **2 of 6** injected errors caught, at **53 us**, zero clean cases flagged | reported, 2026-12-31      | `docs/zero-architecture.md` §"closes at 2 of 6" |
| cold train, in the port         | **0.20 s**                                                                | measured                  | `docs/zero-architecture.md` §judge              |
| trained weights                 | **0 found; generation 0 of 6**                                            | reported                  | PR #1680                                        |

The two route numbers are not the same measure and must never be merged into one: 55% is the frozen
set the heads were built against, 17.9% is held out. The second is the honest one about the world,
and it is the one that must not quietly disappear from a report.

## What has no measurement, and is therefore not pinned

Pinning a guess is worse than an empty row, because a guess in a baseline becomes a target nobody
chose. These stay empty until somebody runs them:

- **memory's benefit** - the 5 MB / 10k turns and 20-50 ms are an estimate; the measurement is
  specified in the architecture document and has not been run.
- **tool-call specialist accuracy** - no specialist exists, so there is nothing to measure.
- **Arabic writer accuracy** - unmeasured; the 1,280.8 MB and 0.9-2.5 s are estimates.
- **deterministic tools' coverage** - "believed most turns, not measured".
- **time to first useful response on a device** - for text, image, screen or a 60-second video. This
  is the number the whole floor argument turns on, and it does not exist yet.
- **video and screen understanding** - no code in the app tree reads either; the OCR result (19 MB
  model, 92.3% on his own screenshot) is a benchmark, not a wired path.
- **model size and memory for anything other than the judge** - the 2.3 GB weights are a file size,
  not a measured footprint under load.

## How a pinned check fails

The rule has to be mechanical or it is a wish:

1. The numbers live in `zero/baseline.json`, one key per row above, each carrying its value, unit,
   the commit it was measured at, and whether it is measured or reported.
2. A check script runs the judge over the frozen sets and prints, for every row, `name value
baseline delta`, so a run that passes still shows the numbers.
3. It fails when a value crosses its baseline in the bad direction beyond the measurement's own
   noise: accuracy below baseline, latency p95 above baseline by more than 20%, size above baseline.
   The tolerance is stated per row rather than global, because 57 us of latency and 62% of accuracy
   do not have the same noise.
4. A row marked reported stays reported until it is re-run; the check does not pretend to enforce it,
   and it says "reported, not re-run" in its own output.

Nothing in this file is a plan. It is the set of numbers a future change has to answer to.

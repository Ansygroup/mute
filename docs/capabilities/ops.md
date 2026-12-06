# Operations

The planning half of running a service: a status rollup from checks the caller supplies, alerts from
rules, a backup schedule with a restore test, cost allocation in cents, and a straight-line forecast.

Nothing here probes a service, sends an alert, deletes a copy or moves money. Every number is either
read from the caller's input or marked estimated.

## Inputs

- Checks: a service name, a status of `up`, `degraded` or `down`, an optional latency, and the page
  or probe the check came from.
- Alert rules: a service, the status that should alert, a minimum number of minutes, and a channel.
- Backup settings: targets with where their copies live, an interval in hours, a retention in days,
  and how often a restore is tested.
- A total in dollars and a list of shares, or a history of at least three points with its source and
  a horizon in days.

## Outputs

- A rollup: the overall status, the counts per status, the slowest check, and the distinct sources.
- Alerts: severity `page` for a down service and `notice` for a degraded one, each quoting its
  source, pages first.
- A backup entry per target: the interval, the copies kept and the restore test interval.
- An allocation per owner in dollars, in cents, adding up to the total exactly.
- A forecast: the slope per day, the next value, `estimated: true`, the source and a note saying it
  is a straight line and not a promise.

## Rules

- A check without a source is refused, and a service may appear once per rollup, so a stale probe
  cannot quietly contradict a fresh one.
- The overall status is the worst of the checks, and an empty list is `unknown`, never `up`.
- An alert is raised only when a rule names the service and the status matches; a service with no
  rule stays silent, which is a decision the owner makes, not one this code makes for him.
- A target that would keep fewer than two copies is refused instead of called a backup.
- A restore test cannot be less frequent than retention, or the copy is gone before it is tested.
- Allocation works in cents with the largest remainder, so the lines always add up to the total.
- A forecast with fewer than three points is refused: two points are a line, not a trend.

## Rejections

- `Every check needs a service name.`
- `Every check needs the page or probe it came from: <name>.`
- `A service can be checked once per rollup: <name>.`
- `An alert rule needs at least one minute: <service>.`
- `An alert rule needs a channel: <service>.`
- `A backup plan needs at least one target.`
- `The backup interval must be above zero hours.`
- `Retention must be a whole number of days, at least one.`
- `A restore test needs a whole number of days, at least one.`
- `A restore test cannot be less frequent than retention.`
- `A target with fewer than two copies is not a backup: <name>. Widen retention or shorten the interval.`
- `A backup target needs where its copies live: <name>.`
- `A total above zero is required.`
- `At least one share is required.`
- `Every share needs an owner.`
- `A share cannot be negative: <owner>.`
- `The shares must add up to 1, and they add up to <sum>.`
- `A forecast needs at least three points of history, or it is a guess.`
- `History cannot hold a negative number.`
- `The horizon must be a whole number of days from 1 to 365.`
- `A forecast needs the source its history came from.`

## Measurement

Measured on this change, `bun test tests/ops.test.ts`: 0 tests before, 6 after, all passing.

The sample run: 3 checks roll up to `degraded` with counts 2 up and 1 degraded, and the slowest
check is 900 ms. A 6-hour interval over 7 days keeps 28 copies. Splitting $100 three ways lands on
33.34 + 33.33 + 33.33 = 100.00. The history 10, 20, 30 forecasts 40 at a horizon of one day.

Not measured, and not claimed: real service availability, how long an alert takes to arrive, whether
a restore actually works, and whether the forecast holds. Nothing here probed a service or sent an
alert.

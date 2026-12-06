# proactivity

Reading a registered source, and turning what it shows into a private prepared update.

## Inputs

`read_source` accepts exactly one shape:

- `{sourceId}`
- `{sourceId, ids}` — 1 to 10 record ids, each at most 1024 characters, no control characters
- `{sourceId, query}` — at most 1000 characters
- `{sourceId, tool, args?}` — a tool name of at most 300 characters, with optional arguments

`proactive_issue` accepts one of four actions: `list`, `read {id}`, `save {...}`, `resolve {id, sources}`.

`save` fields and limits: `matterKey` 200, `primary {sourceId,id}`, `category` 60, `title` 120,
`summary` 600, `benefit` 600, `delayCost` 600, `draft` 20000, `unknowns` up to 8 of 500,
`sources` 1 to 6, `impact` low|medium|high, `delivery` private|offer (default offer),
`evidence` strong|uncertain, `deadline` and `nextCheck` ISO with an offset or null,
`materialChange` none|deadline_advanced|condition_changed|new_option.

## Outputs

- A read returns the records plus `nextCursor` when more pages remain, and the source `mode`.
- A save returns the issue with its id, `/prepared/<id>` url, and status `prepared`, `notified`,
  `resolved` or a closed state.
- Coverage reports one status per source: pending, ready, partial, unavailable, blocked, paused.

## Rules

- A read never changes connected data, and unregistered sources are refused.
- `matterKey` identifies the matter: the same key updates the same issue, a different one creates
  another. Different matters may share a source record.
- `save` omits `id`; `read` and `resolve` require it. `resolve` needs fresh sources.
- The server decides delivery. An offer needs strong evidence, more than low impact, a new or
  changed matter, and no live snooze. A high-impact deadline before the next allowed delivery time
  breaks through quiet hours. No delivery slot inside the window means no nudge.
- Evidence must be fresh, from this turn, from the same source revision, and the source must be
  ready; anything else asks for a re-read instead of saving.
- A draft is never sent to another person.
- `summary` is the nudge text; the server appends the link to the saved draft.
- States: open, offered, resolved, dismissed, with `snoozedUntil`, `notifiedAt` and feedback
  useful|not_useful.
- Evidence versions are ordered before comparison, so repeats and reordering are not a change.

## Rejections

- More than one of `ids`, `query`, `tool`: `Use ids, query or tool, not more than one.`
- `args` without `tool`: `args belong to a tool read.`
- Any other read shape: `Use {sourceId}, {sourceId,ids}, {sourceId,query}, or {sourceId,tool,args?}.`
- A passed deadline: `This deadline has passed. Reassess whether the result is still useful.`
- A next check outside the horizon: `The next check must be within the next <n> days.`
- Stale or foreign evidence: `Read source <id> record <id> again before saving: <reason>.`

## Measurement

Before: 0 tests named for this capability. After: 28 tests — 40 contract assertions, 14 gate tests,
and 1 database test proving that a saved matter holds one row per matterKey, that uncertain
evidence writes no nudge, and that resolve closes it. The database test runs only when
`TEST_DATABASE_URL` is set, which CI provides.

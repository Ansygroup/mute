# Capability specs

One file per capability, one test file per capability, one measured number per capability.
A capability is not finished until all three exist; `scripts/capability-check.mjs` fails the
build when one is missing.

Each row below is a spec. Status, test and measured number for every capability, with or without a spec, are in [catalog.json](catalog.json) and on the published page. They are not repeated here, so there is one set of numbers to trust.

| Capability                        | Spec                                           |
| --------------------------------- | ---------------------------------------------- |
| Source monitoring and event waits | [proactivity.md](proactivity.md)               |
| Resume after interruption         | [resume.md](resume.md)                         |
| Restart recovery                  | [restart-recovery.md](restart-recovery.md)     |
| Supervision                       | [supervision.md](supervision.md)               |
| Per-task limits                   | [sandbox-limits.md](sandbox-limits.md)         |
| Container per task                | [container-per-task.md](container-per-task.md) |
| GitHub as an integration          | [github.md](github.md)                         |
| Media buyer                       | [media-buyer.md](media-buyer.md)               |
| Film studio                       | [film-studio.md](film-studio.md)               |
| Design language                   | [designlang.md](designlang.md)                 |
| Operations and ops research       | [ops.md](ops.md)                               |
| Logo design skill                 | [logo-design.md](logo-design.md)               |
| Wordmark outlines                 | [wordmark.md](wordmark.md)                     |
| Output rules                      | [output-rules.md](output-rules.md)             |
| Behaviour                         | [behavior.md](behavior.md)                     |

## The published page

`docs/public/capabilities/index.html` is built from `catalog.json`, which is the one place a
capability's status, path, test and measurement are written. `scripts/capability-check.mjs` fails
when the page and the catalog disagree, when a spec has no row, when a row names a test that does
not exist, or when a row marked working has no path, test or number. Regenerate the page with
`node scripts/capability-check.mjs --write`, then run `pnpm format`.

## The CI skip budget

The `check` job runs the whole suite and fails when the number of skipped tests passes
`MAX_SKIPPED` (currently 20, in `.github/workflows/check.yml`). A test that skips itself when
docker or a database is unavailable still counts as skipped, so a new capability test that cannot
run in CI spends the budget and can fail the build even when every test that did run passed.

Write the test so it runs in CI where the mechanism allows it: `tests/sandbox.test.ts` drives the
real workspace supervisor with a local launcher instead of docker, and that is enough to prove the
seconds limit kills a command with exit 124. Keep docker-gated tests for what only a container can
show. Do not raise the cap to fit a new test, and do not delete a test to make room.

## Adding a capability

1. Copy the five headings below into `docs/capabilities/<name>.md`.
2. Add `tests/<name>.test.ts` (or `<name>-<aspect>.test.ts`) starting with the same name.
3. Fill the Measurement line with a number measured before and after.
4. Add the row to `catalog.json` (the README lists only specs), then regenerate the page.

## Spec headings

- **Inputs** — every accepted shape, with its limits.
- **Outputs** — what the caller gets back, including partial and empty results.
- **Rules** — the behaviour that must hold, including ordering and de-duplication.
- **Rejections** — each refusal with its exact message.
- **Measurement** — the number before, the number after, and how it was taken.

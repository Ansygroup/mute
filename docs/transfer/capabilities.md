# Capability checks

A capability counts as present only when its check can fail. Each row names the test file that
fails when the behaviour is removed, and the binary check the test asserts. Paths are relative to
the repository root.

## Runtime durability

| Capability            | Binary acceptance check                                                                                                                                                                    | Test that fails without it                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Durable turn queue    | A turn written to `turns` with status `queued` is claimed once by `claimTurns` and marked `running` with a lease; a second claim does not take it                                          | `tests/schedules.test.ts`, `tests/check-in.test.ts`                                                |
| Restart recovery      | A turn left `running` by a stopped process is put back in the queue once when nothing outside was in flight, and is refused when an approval or a started send, pay or write was in flight | `tests/restart-recovery-plan.test.ts` (7 decisions), `tests/restart-recovery.test.ts` (PostgreSQL) |
| Interrupted-call note | A resumed turn is told, by name, about a call whose result is unknown, and is not told about calls that finished or never left                                                             | `tests/resume-call.test.ts`, `tests/resume-wiring.test.ts`, `tests/resume-wiring-store.test.ts`    |
| Scheduling            | A schedule is stored with its next run and a job, re-armed at startup from `schedules`, and a missed run is recorded as skipped rather than replayed                                       | `tests/schedules.test.ts`                                                                          |
| Task queue and checks | An open task with `next_check` due starts one continuation turn, and none while the session already has a queued, running or waiting turn                                                  | `tests/task-tools.test.ts`, `tests/task-classification.test.ts`                                    |
| Supervision           | A process that exits is started again up to the limit, a process that fails its health probe is restarted, and a healthy one is left alone                                                 | `tests/supervision.test.ts`                                                                        |
| Memory                | A note saved from the owner's words is written to `memory/MEMORY.md` in `private_objects`, is searchable, and is never written by the model directly                                       | `tests/memory-application.test.ts`, `tests/memory-note.test.sh`                                    |
| Project memory        | A decision, task or idea is stored with its status and `wake_at` and read back by project                                                                                                  | `tests/project-memory.test.ts`                                                                     |

## Deciding and acting

| Capability        | Binary acceptance check                                                                                                                                 | Test that fails without it                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| One trust check   | A non-read app action runs only when the owner's words, a schedule instruction or a rule cover it, and is asked about otherwise                         | `tests/approvals.test.ts` (4 files), `tests/permission-rules.test.ts` |
| Uncertain actions | A confirmed action runs once; a failed or interrupted one is recorded uncertain and never re-run                                                        | `tests/approvals-application-1.test.ts` and its siblings              |
| Spend limits      | A monthly limit stops further model work and says which limit was reached                                                                               | `tests/budget-alerts.test.ts`, `tests/task-budget.test.ts`            |
| Vault             | No tool returns a saved password, code or card to the model                                                                                             | `tests/vault.test.ts`                                                 |
| Channels          | An inbound message is stored once and drained once, and a reply that was being sent when the process stopped is marked uncertain rather than sent twice | `tests/channels.test.ts`, `tests/channel-delivery.test.ts`            |
| Untrusted content | App, browser, web and event content never counts as owner words                                                                                         | `tests/approvals.test.ts`, `tests/agent-guard.test.ts`                |

## Execution

| Capability          | Binary acceptance check                                                                           | Test that fails without it                               |
| ------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Sandboxed execution | A command runs in the workspace container with no host paths and no provider keys                 | `tests/sandbox.test.ts`, `tests/sandbox-run.test.ts`     |
| Browser             | A browser step runs in the container, and the live view and sign-in paths stay inside it          | `tests/browser.test.ts`, `tests/browser-sign-in.test.ts` |
| Parallel work       | Two tasks run at once up to the lane caps, and a lane lease expires so a dead holder cannot block | `tests/task-tools.test.ts`, `tests/lanes.test.ts`        |

## How to add one

Restart recovery and supervision are in review in this change set, so their two test files and
`tests/supervision.test.ts` arrive with them.

Add the row to `docs/capabilities/catalog.json`, a spec in `docs/capabilities/<name>.md` with the
five headings the checker requires, and `tests/<name>*.test.ts`. `node
scripts/capability-check.mjs` fails until all three exist, which is what keeps this table honest.

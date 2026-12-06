# Plan: running unattended

The order below is by what stops Mute from running a day without someone touching it. Items 1 and
2 are in review in this change set; the rest are not written yet. Each item names where it lands
and the check that proves it is done.

## Done, in review

1. **Restart recovery.** A turn the last process left running continues once by itself when
   nothing outside had started. Lands in `src/server/restart-resume.ts`,
   `src/shared/auto-resume.ts` and the startup path in `src/server/thread.ts`. Proved by
   `tests/restart-recovery-plan.test.ts` and `tests/restart-recovery.test.ts`.
2. **Supervision.** The server is restarted when it exits or stops answering `/api/health`, at most
   five times in ten minutes. Lands in `scripts/supervise.mjs`, `scripts/start.mjs` and the
   self-host image's command. Proved by `tests/supervision.test.ts`.

## Next, by effect on unattended running

3. **A machine that does not sleep.** Schedules run only while the process is on an awake machine;
   the code says so to the owner (`src/server/thread.ts`, `offlineHint`) and the deployment pages
   describe the options (`docs/src/content/docs/deploy/cloud-vm.mdx`, `mac-mini.md`). Nothing
   enforces it. Size: small. Lands in the deploy pages plus one startup warning when the desktop
   app runs on battery or has sleep enabled. Proved by a test on the warning condition.
4. **A scheduled backup.** `deployment/self-host/backup.sh` is manual, and everything that matters
   is in PostgreSQL: memory, decisions, open tasks, schedules, approvals. Size: small. Lands as a
   compose service or a host timer that runs `backup.sh` nightly and keeps seven copies, plus a
   documented restore check. Proved by running the restore into a fresh project once.
5. **The uncertain outbox.** A channel reply that was being sent when the process stopped is
   marked `uncertain` with `reason='interrupted_send'` (`src/server/channels.ts`) and is never
   re-sent or shown again. Size: medium. Lands as a question to the owner in the chat, with the
   message text and one action to send it again. Proved by a test that a stopped send becomes one
   question and no automatic retry.

## Later

6. **Memory snapshot.** `memory/MEMORY.md` lives only in `private_objects`. A nightly copy written
   to the server data volume is cheap insurance against a bad migration. Size: small.
7. **Turn retention.** `turns`, `turn_events` and `model_call_traces` grow without a bound. Size:
   medium. Archive past a horizon rather than delete, so a restart does not lose history.
8. **Dead letters for failed turns.** A failed turn stays failed until the owner acts. Size:
   medium. A bounded retry with backoff for failures that never reached an outside action, using
   the same refusal rules as restart recovery.
9. **Checkpointing inside the workspace container.** Work that runs there is lost when the
   container restarts, and only the tool call around it is recorded. Size: large, and the value is
   low until the items above are done.

## What is deliberately not planned

- More than one server process against one database. The owner is one installation, and two copies
  can run the same schedules or answer the same bot (`docs/src/content/docs/deploy/server-operations.md`
  says so before a restore).
- Restarting work that reached an outside action. That stays with the owner, by rule.

# Decisions and corrections

Each entry names the code that carries the decision and the reason it was made. Reasons come from
the repository's own text: the spec files, `DEFERRED-WORK.md`, and the comments next to the code.

## Decisions

1. **A resumed turn never guesses what went on the wire.** `src/shared/pending-call.ts` decides per
   call: `done` is skipped, `pending` runs, a started read runs, a started write is refused and a
   started send, pay or publish asks the owner. Reason, from `docs/capabilities/resume.md`: the
   call itself is not persisted, so the decision is made from the status the turn recorded before
   it stopped, and is kept pure so it can be tested without a database.
2. **An unknown tool name is treated as external.** `src/shared/call-kind.ts`. Reason, from its
   comment: an unknown tool may already have sent something, and asking the owner is the safe
   branch while re-running it is not.
3. **Nothing is retried automatically after a side effect, approval or reply has started.**
   `AGENTS.md`. A single bounded retry is allowed only for a provably read-only, pre-commit
   model or transport failure (`src/server/thread.ts`, `maxReadOnlyRetries`). Reason: a second
   send or payment is worse than a stopped turn.
4. **Memory is one store, in PostgreSQL.** `src/server/memory.ts` keeps `memory/MEMORY.md` in
   `private_objects`; `importMemoryFile` reads the old file under the data folder once and removes
   it. Reason: one copy, so a file on disk cannot drift from what the runtime reads.
5. **The environment variables were not renamed with the product.** `DEFERRED-WORK.md`. Reason:
   renaming `NOD_*` breaks an existing `.env`, an existing data folder or an installed protocol
   handler, so it needs its own change with a migration path.
6. **Desktop releases are published unsigned.** `DEFERRED-WORK.md`. Reason: there is no signing
   identity of this project's own, so Windows warns before the installer runs and the in-app updater
   refuses the build. Each release's notes come from the merged pull requests between tags
   (`scripts/release-notes.mjs`), not from a body typed by hand.
7. **A restart picks work up once, and only when nothing outside started.** This change set,
   `src/server/restart-resume.ts` and `src/shared/auto-resume.ts`. Reason: a restart should not
   make the owner reply to work Mute can finish itself, and must not repeat a send, payment or
   write whose result is unknown.
8. **Supervision is bounded.** `scripts/supervise.mjs`. Reason: a broken start should fail loudly
   after five restarts in ten minutes, not loop quietly for a night.

## Corrections

1. **The resume note was written for a turn that had no rows.** Pending calls are recorded against
   the turn that ran them (`pending_tool_calls`, `src/server/pending-calls.ts`), while
   `resumeTurn` creates a child turn with a new id (`src/server/thread.ts`). The note is read for
   the turn being executed, so a real resume read nothing. The restart recovery in this change set
   keeps the interrupted turn's id instead of creating a child, so the rows and the note line up.
   `tests/restart-recovery-plan.test.ts` fails if the decision ignores the recorded calls.
2. **The local start path had no supervisor.** `scripts/start.mjs` exited with its child, so a
   crash stopped Mute until someone started it again. It now runs the server under
   `scripts/supervise.mjs`, and `tests/supervision.test.ts` fails if a restart stops happening.
3. **A container that stopped answering stayed up.** Docker's restart policy acts on exits, not on
   health. The self-host image's command is now the supervisor, which probes `/api/health` and
   restarts the process itself; `deployment/self-host/compose.yaml` keeps its healthcheck for
   `docker compose up --wait`.
4. **Resume could only say "this step is not done".** From the measurement in
   `docs/capabilities/resume.md`: before that change, nothing stored a call in flight, so a
   resumed turn had no way to know what had already gone out. `pending_tool_calls` and the note in
   `src/runtime/index.ts` closed it, with tests in `tests/resume-wiring.test.ts` and
   `tests/resume-wiring-store.test.ts`.

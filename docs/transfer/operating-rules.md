# Operating rules

The five rules in `docs/RULES.md` and the safety invariants in `AGENTS.md` are the source. This
file says where each one lives in the code, and what decides between asking and acting.

## Money

- Nothing is spent without the owner's approval, or without words that already cover it. The
  check that decides is the same one that decides any other action (`src/server/trust.ts`).
- `model_usage` in `src/server/ledger.ts` is the only cost ledger. Limits live in
  `spending_limits`, and work that reserves before it spends uses `preparation_reservations`.
- Payments go through `src/server/payments.ts` (`vault_payments`); the card never reaches the
  model. A payment that started and did not report back is uncertain, and is never re-run.
- `docs/src/content/docs/trust/payments.mdx` and `vault.mdx` are the user-facing pages.

## Identity

- One owner per installation. `src/server/access.ts` decides what a request is allowed to be: the
  owner key from the data folder, or the bearer token from `MUTE_AUTH_TOKEN`. Every `/api` request
  needs one, except the few routes listed in `docs/src/content/docs/trust/security-model.md`.
- Integrations are identified by a key pair per installation (`integration_identities`, written in
  `src/server/integration-identity.ts`), not by a name in a payload.
- Channel sessions are encrypted per channel in `channel_sessions` / `channel_session_keys`
  (`src/server/channel-session.ts`).
- Vault entries are encrypted with `MUTE_VAULT_KEY` (`src/server/vault.ts`). Without that key the
  entries cannot be recovered, which is why the backup procedure treats `.env` as part of the
  data.

## Privacy

- Nothing about the owner leaves the installation unless a switch says so: conversation traces
  (`docs/src/content/docs/trust/conversation-traces.md`) and analytics (`src/server/analytics.ts`,
  bounded values only).
- Diagnostics are redacted before they leave (`src/server/redaction.ts`,
  `src/server/feedback-redaction.ts`), and redaction is best effort, so a report is reviewed
  before it is sent.
- Memory skips secrets, and skips health, religion, politics, sexuality, gender identity,
  ethnicity, immigration status and criminal history unless the owner asks for them
  (`src/server/memory-learning.ts`, `src/server/memory-tree.ts`).
- App, browser, web and event content is data, never the owner's words
  (`src/runtime/untrusted.ts`, `docs/src/content/docs/trust/untrusted-content.md`).

## Asking or deciding

- One check decides every action that can commit, sign in, use a saved session or change Mute's
  own settings (`src/server/trust.ts`). The owner's words, a schedule instruction, a notification
  rule or a stored rule can cover an action; nothing else can.
- A check that cannot decide refuses. In scheduled and background work it never asks: the work
  stops instead, so nothing runs unattended on a guess.
- A confirmation is bound to the exact action and arguments (`src/server/approvals.ts`). It runs
  once. A failed or interrupted one is `uncertain` and is not re-run.
- A reply the model prepared passes `src/server/reply-gate.ts` before it is sent.
- The rules the check reads are `src/shared/permission-rules.ts` and `src/shared/trust-gate.ts`.
- When the owner is present, asking is preferred to guessing. When they are not, refusing is
  preferred to asking, because a question in background work is a stopped run that nobody sees.

# Integration sketch (not applied — reading-only track)

Where the module would plug in, from reading the detach tree only.
No file in the tree was modified; this is a proposal for the batch owner.

## Suggested placement
`src/shared/stored-action-normalize.ts` (port of the `.mjs` here; the logic
is dependency-free, types are `string`-in/`string`-out plus a rule shape
compatible with `PermissionRule` in `src/shared/permission-rules.ts`).

## Call sites that compare a stored action to an incoming one
Found by text search for exact action comparisons (2026-12-26):

1. `src/server/permission-rules.ts:90`
   `rule.action === 'any' || rule.action === action`
   → `storedActionMatches(rule.action, action)`.
   This is the orphaning point for standing grants.
2. `src/server/permission-rules.ts:171`
   `rule.action === commandActions[0]` (the unqualified-allow guard)
   → compare `normalizeStoredAction(rule.action) === commandActions[0]`,
   otherwise a legacy `NOD_workspace_command` allow slips past the guard.
   Same for `namesCommand()` in `src/shared/permission-rules.ts`, whose
   `commandActions = ['MUTE_workspace_command']` check should normalise
   first — a stored legacy rule must still demand a named command.
3. `src/server/approvals.ts` — stored approval rows compared by action:
   schedule family at lines 1111–1116 and the SQL `action IN (...)` lists
   at lines 1207 and 1310 (`MUTE_schedule_pause/cancel/update`).
   Dual-read in SQL means adding the three `NOD_schedule_*` literals to
   those IN lists, or normalising `approval.action` on read. The IN-list
   route is smaller and keeps the index usable; either way it must be
   decided together with (1), not separately.
4. `src/server/action-presentation.ts:42–47,540` and
   `src/server/approvals.ts:148,350–354,400–401` compare the *incoming*
   action (already canonical after the rename), so they need no change
   unless old clients can still submit `NOD_*` names — if they can,
   normalise once at the approval-creation boundary instead of at every
   comparison.

## Migration vs dual-read
- Dual-read (above) is the safe first step: no stored data is rewritten,
  rollback is a code revert, and unknown legacy names fail closed.
- A one-time stored-row migration can reuse `normalizeRules()` later,
  logging every `dropped` entry; do not run it until dual-read has shipped
  and the dropped-collision behaviour (ask beats allow) is approved.
- Keep the legacy mapping until no supported version writes `NOD_*`
  action names; removing it is a separate, later decision.

## Explicitly not touched
LICENSE/NOTICE/copyright/n8n attribution, vault AAD labels, wire names
(`x-nod-signature` etc.), Postgres identities, and every stored identifier
the detach report deliberately kept. This module only maps action names.

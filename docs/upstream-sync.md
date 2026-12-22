# Taking work from n8n-io/nod

Mute is a modified version of [n8n-io/nod](https://github.com/n8n-io/nod). This file is the ledger of what we
took from upstream, what we left and why. Its job is to make the next round cheap: nobody should
have to re-read the same upstream commit to reach the same decision.

`scripts/upstream-sync.sh` prints how far behind upstream Mute is. At the last count, against upstream
main `0355691a` (2026-12-07), Mute was **210 commits behind and 650 ahead**, with the merge base
still at `4178ac0f` (2026-11-27). Six desktop releases (0.10.4 to 0.10.9) landed in that window.
Of the 387 files those commits touch, 265 were also changed on this side, so a merge of upstream
main is not a realistic route. Take commits, not branches.

## Rhythm

- **Weekly**, on a fixed day: triage everything upstream landed since the last round into take now,
  take later and decline, and write each decision below.
- **Out of band, within 48 hours**: performance, security, data loss, provider compatibility, and
  any crash or timeout in the browser or desktop path. Those do not wait for the weekly round.
- **Never merge upstream main.** Cherry-pick onto `adopt/<topic>`, run typecheck, lint and the
  tests the change touches, and name the upstream sha in the commit and the PR.

## When not to take a change

Decline, or defer, when any of these is true:

1. It only works if Mute also takes a subsystem Mute replaced or never had. Porting the subsystem
   is a separate decision with its own risks.
2. It reverses a decision already made here: the rebrand, no Arabic, the budget and tool-search
   seam, the owner slot, the composer.
3. It is an upstream eval or docs change and Mute's own suite already covers the behaviour.
4. It needs a non-additive schema migration on a `db.ts` that has diverged.
5. It points at upstream branding, endpoints or telemetry.
6. Its tests fail on this tree. A port that nearly works is worth less than a file that passes.

## Ledger

| Upstream sha | Date       | What it is                                                                           | State                                                         | Reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------ | ---------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `151f00a2`   | 2026-11-30 | Attach the browser driver before a session's first navigation (#1706)                | **Taken** in `adopt/low-memory-tier`                          | Prerequisite for `0355691a`. Mute still guarded the blank navigation with `&& viewport`; without the fix a first open with no viewport can time out after 25 seconds. One line plus its test change.                                                                                                                                                                                                                                                                                                           |
| `0355691a`   | 2026-12-07 | Low-memory local computer and browser tier for hosts of 8 GB or less (#1857)         | **Taken** in `adopt/low-memory-tier`, commit `30487c1a`       | Directly the owner's weight complaint. Adapted: upstream's hunk assumed a `readOnly` option on `command()` and a reopen mode on the open path, both from `dd42dfae`, which Mute does not have, so the restart wrapper was applied without them. The desktop-app doc page it edits was removed here in the rebrand, so it was not resurrected.                                                                                                                                                                  |
| `5a47a304`   | 2026-12-03 | Hot-path SQL indexes and GIN history pushdown (#1753)                                | **Taken** in `adopt/sql-indexes`, commit `23870b13`           | Applied with no conflicts. Measured on 20,000 messages: history search 324 ms on main against 108 ms here. The new indexes made no difference at that size; the gain is the query rewrite.                                                                                                                                                                                                                                                                                                                     |
| `d9b8c3ce`   | 2026-12-03 | Server queries, response compression, bundle splitting, stream rendering (#1817)     | **Taken in part** in `adopt/server-perf`, commit `8f51f202`   | Taken: the compression hook, parallel `/api/state` and ledger reads, vault, memory, integrations and db query work, lazy PDF loading, memoised `MessageBubble`, batched stream deltas. See the three deferrals below.                                                                                                                                                                                                                                                                                          |
| `397d885b`   | 2026-12-03 | Split secondary pages into async chunks, cache composer Markdown, harden SSE (#1754) | **Declined**                                                  | A competing implementation of the composer, not a mechanical port. Mute clears the composer with `setText('')` and flushes drafts inline; upstream adds `clearText()` through a ref and a debounced `pendingDraft` flush with a markdown memo. The analytics client loading and the settings-section list are the same shape. The composer is the surface the owner types into every day, and a merge that changes typing and draft behaviour cannot be checked without running the app. Keep Mute's composer. |
| `0ca541b6`   | 2026-12-07 | Normalize outgoing tool schemas for strict providers (#1876)                         | **Taken** in `adopt/tool-schema-normalize`, commit `3621a1f5` | One conflict, in the test only: the new test looks for the built-in tool by name and upstream's name is `nod`, which Mute renamed to `mute`. `const` becomes a single-value `enum`, a single-branch `anyOf` is flattened, and a missing type is inferred from an enum's values. `tests/pi.test.ts` 318/318, `tests/agent-guard.test.ts` 112/112.                                                                                                                                                               |

### Deferred pieces of `d9b8c3ce`

| File                                     | State        | Reason                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/web/pages/chat.tsx`                 | **Deferred** | Upstream replaces the message list with a two-part render (persisted elements plus streaming messages) and moves per-message work into memos. Mute's loop carries task cards, the phone offer, the unread divider, approval and choice cards, code requests and per-bubble retry inside it. Either side drops the other's behaviour, and the result cannot be checked without clicking through every card type. Needs a run with the app open. |
| `src/server/schedules.ts`                | **Deferred** | Ported, `tests/schedules.test.ts` failed 3 of 38: "manual runs retain timing and start once across concurrent requests and retries", "a recurring schedule skips while its run works, and a waiting run gives way to the next run". All 38 pass on main. Reverted. Mute keeps its own schedules code until the difference is understood.                                                                                                       |
| `src/web/components/artifact-drawer.tsx` | **Deferred** | Upstream's version imports the preview loading state from `attachment-status.tsx`, a module Mute does not have. Taking the drawer alone would mean adding that module as its own change, with its own review, so the drawer keeps its static import until someone does that.                                                                                                                                                                   |

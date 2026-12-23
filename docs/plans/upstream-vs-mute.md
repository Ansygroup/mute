# Mute vs the original Nod: what to change first

Status: plan only. Nothing here is built, and no issue has been filed. The owner approves filing after
reading this plan.

## How this was measured

- Mute: `Ansygroup/mute` main `67b43ade42a19fba238ad7dbd306178eddfe2355` (merge of #21, 2026-12-03).
- Nod: `n8n-io/nod` main `0060961ea763b885c2f3fa05315748613c7802cc`, downloaded read-only as a source
  archive. Nothing was sent to `n8n-io`.
- Both trees were compared with `diff -rq` and `diff -ruN` and read by hand. No repo code, install,
  build or test was run. Numbers that need a build (bundle sizes, `depSizeMB`, `webDistMB`) are quoted
  from PR #14 or marked as not measured.
- Each number says where it came from.

## Size of the gap

| Measure                                          | Mute    | Nod       | Source                         |
| ------------------------------------------------ | ------- | --------- | ------------------------------ |
| Files in the tree                                | 2,002   | 1,711     | `find -type f`                 |
| Files only in this tree                          | 299     | 35        | `diff -rq`                     |
| Files in both, content differs                   | 357     | 357       | `diff -rq`                     |
| Changed lines in `src/` (added in Mute / in Nod) | +17,420 | +10,917   | `diff -ruN n/src m/src`        |
| Desktop app version                              | 0.10.3  | 0.10.7    | `desktop/package.json`         |
| Runtime dependencies                             | 46      | 47        | `package.json` `dependencies`  |
| Runtime skills in `src/runtime/skills`           | 86      | 31        | `ls`                           |
| Test files `tests/*.test.ts`                     | 47      | 31        | `find tests -name '*.test.ts'` |
| CI workflows / lines                             | 1 / 42  | 12 / 501+ | `.github/workflows`            |
| CI job time on the PR #14 head                   | 335 s   | n/a       | check run `check`, PR #14      |
| `src/server/composition.ts` lines                | 3,957   | 3,121     | `wc -l`                        |

## a) What Nod has that Mute lacks

1. Four releases of fixes. Nod's `desktop/CHANGELOG.md` has 0.10.4 to 0.10.7 (2026-11-30 to 2026-12-02)
   after Mute's last entry, 0.10.3. Those four releases list 15 features, 63 fixes, 4 performance items
   and 6 docs items (88 entries, counted from the changelog). Examples that affect daily use:
   - WhatsApp: connect with WhatsApp's current web version (#1744; Nod pins `@whiskeysockets/baileys`
     7.0.0, Mute still pins 7.0.0-rc14), reliable linking (#1802), keep a linked device through a
     five-minute outage (#1797), send messages as soon as a chat app is paired (#1801).
   - Turns: keep turns alive when the private computer is down, a card is invalid or the model output is
     unusable (#1662).
   - Payments: refuse to submit a card when the checkout amount changes after approval (#1697).
   - Schedules: say why a run did not happen or stopped partway (#1627, #1800), close a task a
     scheduled run opened (#1792), wait until the computer has stayed awake before a due run (#1749).
   - Spot check: `src/server/payments.ts` in Nod has a `vault_payments_pending` index and passes the
     error detail into the "did not finish" message; Mute has neither.
2. Morning brief and wake handling. Files only in Nod: `src/shared/morning-brief.ts` (first brief, daily
   cron `0 8 * * *`), `src/server/awake.ts`, `src/server/sleep-notice.ts`,
   `src/web/components/sleep-notice.tsx`, and evals `morning-brief-busy-day.ts`,
   `morning-brief-quiet-day.ts`. Nod docs (`use/schedules.md`, "Your first morning brief") describe one
   brief at 08:00 the morning after the first app is connected.
3. On-device speech. `src/providers/local-speech/` (7 files, 1,184 lines: Kokoro voice, Whisper
   transcription, ONNX models, a phonemizer worker), wired in `composition.ts` as
   `createLocalSpeechProvider`. Mute does not have it. Voice work in Mute stays gated, so this is listed
   only, not proposed.
4. Smaller items only in Nod: `src/server/approval-targets.ts` (485 lines, approval target checks for
   calendar and similar targets), `src/server/speech-router.ts` (99), `team-bots-card.tsx` (214),
   `attachment-status.tsx`, `settings-sections.ts`, Bifrost gateway models (#1769), Windows docs
   (`docs/src/content/docs/windows/`: 3 pages).
5. CI coverage. Nod's `ci.yml` has jobs `checks`, `images`, `macos`, `windows`, `windows-startup` and
   `secrets`, plus `security.yml`. Mute's `check.yml` is one job and does not run desktop tests or the
   sandbox egress test.

## b) What makes Mute heavy

1. Most database tests never run in CI. 27 test files need a database. They hold 161 test blocks gated
   by `skip: !process.env.TEST_DATABASE_URL` (counted with grep). `check.yml` sets
   `TEST_DATABASE_URL` only for the "Postgres tests" step, which runs 4 files (`lanes`,
   `project-memory`, `task-tools`, `code-graph`) holding 5 of those blocks. The other 156 are skipped on
   every CI run, including 19 in `tests/thread.test.ts`, 9 in `tests/vault.test.ts` (so the vault fix in
   #90 had no database test run in CI), 59 in `tests/integrations.test.ts` and 31 in
   `tests/channel-delivery.test.ts`. A green check does not cover them.
2. Skill catalog. Mute ships 86 runtime skills against Nod's 31. `src/runtime/prompt.ts` (`guides()`)
   lists every skill name in the system prompt on every turn: 1,389 bytes of names in Mute, 549 in Nod
   (name lengths plus separators). Skill names and descriptions together are 15,360 bytes in Mute and
   5,815 in Nod (front matter of each `SKILL.md`). The extra 55 include narrow ones such as
   `pomodoro`, `word-of-day`, `hn-top`, `json-fix`, `cron-explain`. More names make the right skill
   harder for the model to pick; this has not been measured with evals.
3. First load in the web app (quoted from PR #14, measured with a local vite build): startup scripts and
   styles 3,025,641 B raw / 881,619 B gzip on main, entry chunk 2,075,269 B. PR #14 brings this to
   2,435,974 B / 707,048 B. There is no budget for it in `perf-budgets.json` (it holds only
   `depCount` 60, `depSizeMB` 1800, `serverLoadMs` 15000, `webDistMB` 15).
4. Code behind switches that are off by default. Mute-only source files under `src/` add 7,788 lines
   (46 files). Large parts run only with a switch on: code graph (`MUTE_CODE_GRAPH`, about 1,480 lines in
   `code-graph*.ts`, `code-graph-parser.ts`, `ports/code-graph.ts`), voice calls and receptionist demo
   (`MUTE_VOICE_CALLS`, about 1,040 lines), project resume and memory (`MUTE_PROJECT_RESUME`, about 1,040
   lines). No Mute-only source file is unused: each is imported by at least one other file (checked by
   searching imports of every file name). So this is weight to maintain, not dead code.
5. `composition.ts` has grown to 3,957 lines (Nod 3,121). Every new feature is wired there, which makes
   merges with Nod harder.
6. Repository weight, not app weight: `docs/src/assets` is 44,997,980 B, mostly demo videos (the largest
   `mute-demo.mp4` is 9,651,736 B). Same in Nod; listed so nobody counts it as app size.

Not measured (would need an install or build, which the code-safety rule forbids here): `depSizeMB`,
`webDistMB`, `serverLoadMs`, build time. CI prints them in the `perf-report` step.

## c) Top 5 changes for daily use

Ordered by impact: what makes Mute work comes before what makes it look good. Open PRs not repeated
here: #14 (lazy editor), #15 (now empty against main), #91 (rules and review charter).

### 1. Run every database test in CI

- Title: CI: run all database-backed tests, not just 4 files
- Description: 156 of 161 database test blocks are skipped on every CI run because
  `TEST_DATABASE_URL` is set only for the "Postgres tests" step (`.github/workflows/check.yml`). Set it
  for `pnpm test` (or add every database test file to that step). The GitHub app cannot write
  workflow files, so the owner applies the workflow change by hand. Fix any test that then fails.
- Success measure: on the PR's CI run, the test output reports 0 skipped tests whose reason is a missing
  `TEST_DATABASE_URL`, and the `check` job is green. CI time is recorded before and after (today 335 s).

### 2. Bring in Nod's 0.10.4 to 0.10.7 fixes

- Title: Port Nod's 63 fixes from 0.10.4 to 0.10.7, channels and turns first
- Description: Mute's desktop version is 0.10.3; Nod has shipped four releases since. Port fixes in
  small PRs, in this order: WhatsApp and Telegram (#1744 with Baileys 7.0.0, #1802, #1797, #1801, #1798),
  turns (#1662), payments (#1697), schedules (#1627, #1792, #1800). Keep Mute's names, the
  `io.mute.mute` IDs and `NOD_*` variables. Read-only from Nod; nothing is sent upstream.
- Success measure: a checklist in the PR series lists all 63 fix entries, each marked ported or skipped
  with a reason; each ported fix brings its Nod test, and that test passes in Mute's CI.

### 3. Schedules that run on a sleeping computer, and a first morning brief

- Title: Schedules: wait until awake, warn once, and send one first morning brief
- Description: port Nod's wake handling (`awake.ts`, `sleep-notice.ts`, #1749, #1799) and first morning
  brief (`morning-brief.ts`, #1776): one brief at 08:00 the morning after the first app is connected,
  then an offer to make it daily. This is what gives an owner a reason to open Mute every morning. The
  brief only reads; it sends nothing outside and costs nothing beyond the owner's own model use.
- Success measure: tests pass for (a) a due run on a computer that just woke waits until it has stayed
  awake, (b) exactly one brief is scheduled at 08:00 local time after the first app connects and none
  after the second, and (c) the evals `morning-brief-busy-day` and `morning-brief-quiet-day` pass.

### 4. A first-load budget that CI enforces

- Title: Perf: add a startup gzip budget and keep the web app under it
- Description: after #14 lands, add a startup budget to `perf-budgets.json` and make
  `scripts/perf-report.mjs` fail when the startup scripts and styles go over it. Then look for the next
  large chunks to load late; candidates to measure first, not yet measured: `shiki`,
  `emoji-picker-react`, and `posthog-js` when analytics is off.
- Success measure: CI fails when startup gzip is above the budget; the budget starts at the PR #14
  number (707,048 B) and a follow-up PR brings the measured value under 600,000 B.

### 5. A smaller default skill list

- Title: Skills: ship a lean default catalog and make narrow skills opt-in
- Description: 86 skill names go into every system prompt (1,389 B; Nod 31 names, 549 B). Keep the
  skills people use daily in the default list and move narrow ones (for example `pomodoro`,
  `word-of-day`, `hn-top`, `json-fix`, `cron-explain`) to opt-in. No skill is deleted.
- Success measure: the default catalog has at most 45 names, and `pnpm run eval:capability` scores at
  least as well as a baseline recorded on the same model before the change.

## Constraints for all five

- No spending, no secrets in code or tests, no real calls to models, phones or accounts from tests.
- English UI only in Mute; no Arabic UI.
- Internal `io.mute.mute` IDs and `NOD_*` environment variables stay as they are.
- Mute repo rules: no code comments or JSDoc; docs only in `docs/`; extend existing test files where
  possible; synthetic test data only.
- Nothing is written to `n8n-io/nod`: no PRs, issues or comments. Nod is read only.
- Each item is one or more small PRs on `muse/*` branches; the owner reviews and merges.

## Caveats

- Upstream diff counts include lines that differ only because of the Nod to Mute rename.
- The 88 changelog entries were counted, not each checked against Mute's code; some may already be in
  Mute through earlier syncs (for example PR #56). Item 2's checklist settles this per entry.
- The skill-choice effect in b) 2 and c) 5 is a reasoned guess until the eval baseline is run.
- Bundle numbers come from PR #14's own measurement, not from this review.

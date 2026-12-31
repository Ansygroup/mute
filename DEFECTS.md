# Defects

The board the defect lanes work from. One row per defect, one line each: what is wrong, how it was found, how bad it is for a person, and who holds it.

**Severity is what a person hits, not how hard the fix is.**

- **S1** - they cannot use the product, or it loses their work.
- **S2** - it tells them something false, or silently does nothing where it promised something.
- **S3** - it costs them work, time or trust, but they can get where they were going.
- **S4** - internal, or cosmetic, or a test that lies about the other three.

**Holder** is who is on the hook for the next move: `merge-queue`, `gate lane`, `errors lane`, `windows lane`, `phone lane`, `zero lane`, or `owner` when only he can decide. A row marked **blocked-on-owner** carries his question in the row, because a lane agent that has to go and find the question will invent one.

**How a lane claims a row.** A lane does not push and does not edit this file. It claims a row by naming it in its report to Main - "taking Mute S2, the readiness signal" - and Main hands out claims, so two lanes cannot take the same row. The board is updated by whoever merges the fix.

Rows are added when a defect is found, not when it is scheduled. A row is deleted only when the fix is on main, and the fix's sha goes in the commit that deletes it.

## Mute

- **S2 · blocked-on-owner** · The readiness signal reports a model that is not connected while a model is answering: the Windows first-run walk reached the composer and the log said `Process exited. code=0 phase=ready stage=ready engine=not-ready computer=ok` at 21:20:32Z, while `[call] text.pollinations.ai ... first_delta=814ms total=1950ms ... status=ok` had answered at 21:17:06Z. Found 2026-12-30 by reading the `windows-first-run-voice` artifact of run 52838495715 (artifact 18278531576) rather than trusting the check's own verdict. Holder `windows lane`. **Owner question: should the first-run check wait for the app's own words, or for a model actually answering - and which of those two is the truth the app should be changed to report?**
- **S2** · The local model's probe read only whether the request succeeded and drained the body, so a reasoning model that answers 200 with reasoning and no content was called ready and the person found out on their first real turn. Found 2026-12-30 in the same artifact: `[free-tier] call local-model mute-local-4b 200 8056ms stream with no content: reasoning only, failing over`. The fix (a third phase, neither ready nor broken) is #1696, head `e8654c53d`, green apart from the worker-restart row below. Holder `merge-queue`.
- **S2** · A local-road failure produced no card at all: the failure record carried `localRoad` and nothing read it, so the matcher saw no quota shape and the one road whose fix is a key on this machine read as silence. Found 2026-12-30 by the errors lane. The fix is #1697, head `70b40ba54`, green apart from the same row; its `thread.ts` wiring has no test and that gap is stated in its body. Holder `merge-queue`.
- **S2** · The no-key voice control never mounts, so a person with no key has no voice control on the first screen. Found by the review gate 2026-12-30; not yet reproduced from a log by this lane, so the row is the gate's finding and not mine. Holder `gate lane`.
- **S3** · A test file's shard is decided by dealing files largest-first into the shard that is behind, so the file moves between shards whenever the file set changes - and a green shard that does not contain the file proves nothing about it. Found 2026-12-30 after inferring a pass from a shard's colour and having to correct the report: `tests/approvals-application-cases.ts` was in shard 1/3 on head `af0a47434` and in shard 3/3 on `f6fffcb41`, `94251cc12` and `bd3c73ecf`, with no mention of it in the other shards' logs. Holder `gate lane`.
- **S3** · A patch handed to another lane stops applying when main moves under it and nothing reports it; the patch then looks like it is waiting on a decision. Found 2026-12-30 when `r5` had sat for a day for exactly this reason. Every handed-over patch needs a re-check against the head at the moment of use, and a sha named earlier in a pass is worse than no sha. Holder `errors lane`.
- **S3** · Tests that delete from `turns` without clearing `turn_events` first will trip `turn_events_turn_id_fkey` as soon as the code under test writes a line on the turn. Found 2026-12-31: the hook at `tests/thread.test.ts:1282` failed with the FK violation and left rows behind, and seven later tests in the same schema then failed reading like seven separate problems. Eight of sixteen sites still lack the line; a blind line breaks any schema without the table (that is how `tests/vault.test.ts:1759` broke with `relation "turn_events" does not exist`), so the fix is the `to_regclass` question at each site. Holder `merge-queue`.
- **S3** · The adversarial table records a row it cannot carry: release-verify's tag resolution is a workflow step rather than a test, so nothing in `tests/gate-adversarial.test.ts` holds it. Found 2026-12-30 in the table's own header. Holder `gate lane`.
- **S4** · `tests/worker-restart.test.ts` "a worker started after a stop still drains a queued turn" fails in CI and passes locally, and it blocks every merge behind it. Evidence: `check-shard (2/3)` job 163657326664 in run 52865194241, head `e8654c53d` (branch `fix/local-model-probe-reasoning`), 2026-12-30T23:51Z; and `check-shard (1/3)` job 163661174456 in run 52866360359, head `70b40ba54` (branch `fix/model-failure-local-road-kind`), 23:59Z. Both read `AssertionError [ERR_ASSERTION]: a reconcile after a restart returned no thread, so the stopping flag was never cleared`, actual `[]` against the thread id, at `tests/worker-restart.test.ts:104`. Locally the same file is 1 test 1 pass on clean main `074703627`, 5 runs out of 5, and 2 out of 2 on `e8654c53d`. **Reading under test, do not act on it yet:** #1695 merged at 23:49Z between the last green and the first red, and every local pass above was a single-file run - the one configuration where this failure cannot appear. A shard run on `76584389f` against a shard run on `074703627` decides whether this is a regression from #1695 or a real flake. Holder `merge-queue`, first job.
- **S2 · blocked-on-owner** · `#1615` is held: a change is green and ready, and it has not moved since the owner was asked at 09:33 EET. Holder `owner`. **Owner question: أدمجه؟**
- **S3 · blocked-on-owner** · Thirty-nine green PRs are behind main and waiting for the same yes, and the order they go in is his to set. Holder `owner`. **Owner question: person-facing fixes first, then oldest, then the rest - is that still the order?**
- **S4** · `tests/chat-first-screen-model-notice.test.ts` fails on main independently of any of tonight's patches. Found 2026-12-30 while cutting #1696. Holder `gate lane`.

## Mute Phone

- **S2** · The design set is waiting to be built into an app that has no screen of it: the work exists as design and not as a surface a person can open. From the lane's briefing, 2026-12-31; the lane should cite the design set by path in its first report. Holder `phone lane`.
- **S2** · The phone repo's CI has no `pull_request` trigger, so a green on a phone branch is a green about code that will not ship: 59 workflow runs in the repo's history, every Build APK run manual or a push to main, and exactly one `pull_request` run ever, on a different workflow. So no Android change has ever been checked before main. Fix prepared as a two-job workflow (a PR build and unit test, and the main/manual build with the emulator), waiting behind the regression experiment. Holder `phone lane`.

## Zero

**The goal, in his words:** train Zero, make it strong, accept every kind of input, compete with the strong models on every front. The honest decomposition, and no row may imply otherwise: general ability is not reachable at this size; one narrow task is reachable and proven in the ecosystem; "every kind of input" is Mute's job converting input to text, not the model's job accepting formats.

- **High** · Zero persists no trained weights. The four heads are `by lazy` and retrain from the synthetic curriculum in memory on every cold start, so there is nothing to load and nothing to ship. Evidenced from `ZeroShadow.kt` and `ZeroCurriculum.kt` in `mute-phone` by the Zero lane, 2026-12-31. The fix is a weights artifact plus a load path; the proof is a cold start that does zero training steps and returns the same decisions. Holder `zero lane`.
- **High** · Held-out route accuracy has no bar. The test asserts intent >= 50% and nothing else; route, danger recall and privacy recall are computed and printed and asserted by nothing, which is why 17.9% routing could not fail CI. Same source, same lane. The fix is a floor on each so a regression goes red. Holder `zero lane`.
- **Medium** · The held-out set is 24 synthetic phrases authored next to the curriculum by the same hand, so any number from it is a synthetic floor and not device proof. Same source, same lane. The fix is a larger frozen set with its own provenance, and the device number as the headline. Holder `zero lane`.
- **Sound, and not a defect** · On text with no seen features all four heads tie, the first enum wins, and confidence lands at 0.339 against an abstain floor of 0.35 - so unseen text abstains rather than acting. That is the intended behaviour and it should not be "fixed". Recorded here so a lane does not spend a night on it. Holder `zero lane`, no action.

## Fixed tonight, for the record

Not work to pull - listed so nobody re-finds them and so the board can be checked against what actually landed. Delete this section when it stops being useful.

- The keyless free-tier ceiling was `27` characters, inferred from a measurement taken while the provider's alias was broken; the provider's own 413 states 16,000 and a 4,566-character turn answered 200. Fixed in #1695 (`074703627`).
- The money gate did not know `charge`, `settle`, `debit`, `invoice` or `withdrawal`, so `NOD_charge_card` and `NOD_settle_invoice` passed a gate whose job is "this moves money". Fixed in #1694 (`76584389f`), with a table that holds it to it.
- A refused task close was thrown rather than returned, so it could not be written down and a task left open looked like a turn that never asked. Fixed in #1691 (`9c53e4478`).
- A trigger event whose run could not start put itself back at the head of the queue and stopped the pass, holding every event behind it. Fixed in #1388 (`8672302bb`).
- The recall's word class was Latin and Arabic only, so a question in an Indic script yielded no words, the text fallback never ran, and the recent rows came back looking like a search result. Fixed in #1692 (`33131d0fb`).

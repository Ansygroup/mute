# Defects

The board the defect lanes work from. One row per defect, one line each: what is wrong, how it was found, how bad it is for a person, and who holds it.

**Severity is what a person hits, not how hard the fix is.**

- **S1** - they cannot use the product, or it loses their work.
- **S2** - it tells them something false, or silently does nothing where it promised something.
- **S3** - it costs them work, time or trust, but they can get where they were going.
- **S4** - internal, or cosmetic, or a test that lies about the other three.

**Holder** is who is on the hook for the next move: `merge-queue`, `gate lane`, `errors lane`, `windows lane`, or `owner` when only he can decide. A row marked **blocked-on-owner** carries his question in the row, because a lane agent that has to go and find the question will invent one instead.

Rows are added when a defect is found, not when it is scheduled. A row is deleted only when the fix is on main, and the fix's sha goes in the commit that deletes it.

## Mute

- **S2 · blocked-on-owner** · The readiness signal reports a model that is not connected while a model is answering: the Windows first-run walk reached the composer with the log line `engine=not-ready` at quit, while `[call] text.pollinations.ai ... status=ok` had answered 200 with an 814ms first token four minutes earlier. Found 2026-12-30 by reading the `windows-first-run-voice` artifact from run 52838495715 rather than the check's own verdict. Holder `windows lane`. **Owner question: should the check wait for the app's own words, or for a model actually answering - and which of those two is the truth the app should be changed to report?**
- **S2** · The local model's probe read only whether the request succeeded and drained the body, so a reasoning model that answers 200 with reasoning and no content was called ready and the person found out on their first real turn. Found 2026-12-30 from the same artifact: `[free-tier] call local-model mute-local-4b 200 8056ms stream with no content: reasoning only, failing over`. The fix (a third phase, neither ready nor broken) is #1696, green, unmerged because of the worker-restart row below. Holder `merge-queue`.
- **S2** · A local-road failure produced no card at all: the failure record carried `localRoad` and nothing read it, so the matcher saw no quota shape and the one road whose fix is a key on this machine read as silence. Found 2026-12-30 by the errors lane. The fix is #1697, green, unmerged for the same reason; its `thread.ts` wiring has no test and that gap is stated in its body. Holder `merge-queue`.
- **S2** · The no-key voice control never mounts, so a person with no key has no voice control on the first screen. Found by the review gate 2026-12-30; not yet reproduced from a log by this lane, so the row is the gate's finding and not mine. Holder `gate lane`.
- **S1** · `tests/worker-restart.test.ts` "a worker started after a stop still drains a queued turn" fails in CI and passes locally: `a reconcile after a restart returned no thread, so the stopping flag was never cleared`, actual `[]` against a thread id. Found 2026-12-31 on two branches ten minutes apart, in shard 2/3 and shard 1/3; 5 local runs on clean main and 2 on a branch head all passed. It blocks every merge behind it, and a merge queue blocked on a signal nobody can trust is worse than a red. Holder `merge-queue`, first job.
- **S3** · A test file's shard is decided by dealing files largest-first into the shard that is behind, so the file moves between shards whenever the file set changes - and a green shard that does not contain the file proves nothing about it. Found 2026-12-30 after inferring a pass from a shard's colour and having to correct the report. `tests/approvals-application-cases.ts` was in shard 1/3 on one head and shard 3/3 on three others. Holder `gate lane`.
- **S3** · A patch handed to another lane stops applying when main moves under it and nothing reports it; the patch then looks like it is waiting on a decision. Found 2026-12-30 when `r5` had sat for a day for exactly this reason. Every handed-over patch needs a re-check against the head at the moment of use, and a sha named earlier in a pass is worse than no sha. Holder `errors lane`.
- **S3** · Tests that delete from `turns` without clearing `turn_events` first will trip `turn_events_turn_id_fkey` as soon as the code under test writes a line on the turn. Found 2026-12-31: one such hook failed with the FK violation and left rows behind, and seven later tests in the same schema then failed reading like seven separate problems. Eight of sixteen sites still lack the line; a blind line breaks any schema without the table (that is how `vault.test.ts` broke), so the fix is the `to_regclass` question at each site. Holder `merge-queue`.
- **S3** · The adversarial table records a row it cannot carry: release-verify's tag resolution is a workflow step rather than a test, so nothing in `tests/gate-adversarial.test.ts` holds it. Found 2026-12-30 in the table's own header. Holder `gate lane`.
- **S2 · blocked-on-owner** · `#1615` is held: a change is green and ready, and it has not moved since the owner was asked at 09:33 EET. Holder `owner`. **Owner question: أدمجه؟**
- **S3 · blocked-on-owner** · Thirty-nine green PRs are behind main and waiting for the same yes, and the order they go in is his to set. Holder `owner`. **Owner question: person-facing fixes first, then oldest, then the rest - is that still the order?**
- **S4** · `tests/chat-first-screen-model-notice.test.ts` fails on main independently of any of tonight's patches. Found 2026-12-30 while cutting #1696. Holder `gate lane`.

## Mute Phone

Nothing known in this lane. No defect here has been found, reported or reproduced by this lane, and no row is invented to fill the section. The first row belongs to whoever finds one.

## Zero

Nothing known in this lane. Same as above: an empty lane is worth more than a made-up row, because a lane agent will spend its night on whatever is at the top.

## Fixed tonight, for the record

Not work to pull - listed so nobody re-finds them and so the board can be checked against what actually landed. Delete this section when it stops being useful.

- The keyless free-tier ceiling was `27` characters, inferred from a measurement taken while the provider's alias was broken; the provider's own 413 states 16,000 and a 4,566-character turn answered 200. Fixed in #1695 (`074703627`).
- The money gate did not know `charge`, `settle`, `debit`, `invoice` or `withdrawal`, so `NOD_charge_card` and `NOD_settle_invoice` passed a gate whose job is "this moves money". Fixed in #1694 (`76584389f`), with a table that holds it to it.
- A refused task close was thrown rather than returned, so it could not be written down and a task left open looked like a turn that never asked. Fixed in #1691 (`9c53e4478`).
- A trigger event whose run could not start put itself back at the head of the queue and stopped the pass, holding every event behind it. Fixed in #1388 (`8672302bb`).
- The recall's word class was Latin and Arabic only, so a question in an Indic script yielded no words, the text fallback never ran, and the recent rows came back looking like a search result. Fixed in #1692 (`33131d0fb`).

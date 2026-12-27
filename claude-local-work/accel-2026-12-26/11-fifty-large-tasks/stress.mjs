#!/usr/bin/env node
// Extra stress challenges on the actual current Mute Core + planParallel.
// Synthetic only. Each challenge reports pass/fail with evidence detail.
import { Core } from "../08-new-architecture/01-core/src/core.mjs";
import { planParallel } from "../08-new-architecture/02-behavior/src/behavior.mjs";

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass: !!pass, detail });
}
const ev = (s) => ({ evidence: { kind: "result", summary: s }, actualCost: 1 });

// 1. Worker failure: blocks only dependents, independents finish, partial honest.
{
  const core = new Core({ budgetCap: 100 });
  core.addCard({ id: "a", goal: "A", estCost: 1 });
  core.addCard({ id: "b", goal: "B depends A", deps: ["a"], estCost: 1 });
  core.addCard({ id: "c", goal: "C independent", estCost: 1 });
  const rep = await core.runAll(async (p) => {
    if (p.id === "a") throw new Error("worker died");
    return ev(`done ${p.id}`);
  }, { maxParallel: 4 });
  record("worker_failure_blocks_only_dependents",
    rep.failed.includes("a") && rep.blocked.includes("b") &&
    rep.done.includes("c") && rep.partial === true,
    { done: rep.done, failed: rep.failed, blocked: rep.blocked, partial: rep.partial });
}

// 2. Cancellation: pending cascade + running token honoured, cannot complete after.
{
  const core = new Core({ budgetCap: 100 });
  core.addCard({ id: "x", goal: "X", estCost: 1 });
  core.addCard({ id: "y", goal: "Y dep X", deps: ["x"], estCost: 1 });
  core.addCard({ id: "z", goal: "Z dep Y", deps: ["y"], estCost: 1 });
  const cancelled = core.cancel("x", "user stop");
  let completeAfterCancel = "not-tried";
  try { core.complete("x"); completeAfterCancel = "COMPLETED-BUG"; }
  catch (e) { completeAfterCancel = e.code; }
  record("cancellation_cascade_pending",
    cancelled.cascaded.length === 2 &&
    core.cardView("z").status === "cancelled" &&
    completeAfterCancel !== "COMPLETED-BUG",
    { cascaded: cancelled.cascaded, z: core.cardView("z").status, completeAfterCancel });

  const core2 = new Core({ budgetCap: 100 });
  core2.addCard({ id: "run", goal: "long", estCost: 1 });
  const rep2Promise = core2.runAll(async (p, token) => {
    core2.cancel("run", "stop mid-flight");
    token.throwIfCancelled();
    return ev("should not count");
  }, { maxParallel: 1 });
  const rep2 = await rep2Promise;
  record("cancellation_running_token",
    rep2.cancelled.includes("run") && rep2.done.length === 0,
    { done: rep2.done, cancelled: rep2.cancelled });
}

// 3. Write conflict: same resource serialised by planParallel; cycle rejected.
{
  const plan = planParallel([
    { id: "w1", deps: [], writes: ["report.md"] },
    { id: "w2", deps: [], writes: ["report.md"] },
    { id: "r1", deps: [], writes: ["other.md"] },
  ]);
  const waveOf = (id) => plan.waves.findIndex((w) => w.includes(id));
  let cycle = "not-tried";
  try {
    planParallel([{ id: "p", deps: ["q"] }, { id: "q", deps: ["p"] }]);
    cycle = "ACCEPTED-BUG";
  } catch (e) { cycle = e.message; }
  record("write_conflict_serialised_and_cycle_rejected",
    waveOf("w2") > waveOf("w1") && waveOf("r1") === 0 && cycle !== "ACCEPTED-BUG",
    { waves: plan.waves, cycle });
}

// 4. Forgotten memory: content erased, recall empty, tombstone only,
//    snapshot checksum still valid, no resurrection.
{
  const core = new Core({ budgetCap: 10 });
  core.remember({ id: "m1", text: "سر صناعي يجب نسيانه", source: "synthetic test" });
  const before = core.recall("سر صناعي").length;
  core.forget("m1");
  const after = core.recall("سر صناعي").length;
  const snap = core.snapshot();
  const restored = Core.restore(snap);
  const afterRestore = restored.recall("سر صناعي").length;
  const raw = JSON.stringify(snap);
  record("forgotten_memory_erased_no_resurrection",
    before > 0 && after === 0 && afterRestore === 0 && !raw.includes("سر صناعي"),
    { before, after, afterRestore, contentInSnapshot: raw.includes("سر صناعي") });
}

// 5. Malicious / hostile inputs: content in card, bad id, oversized context,
//    evidence tamper detection, completion without evidence refused.
{
  const core = new Core({ budgetCap: 100, cardContextLimit: 512 });
  const attempts = {};
  try { core.addCard({ id: "ok", goal: "g", inputs: [{ ref: "r", content: "INJECT" }] }); attempts.contentInCard = "ACCEPTED-BUG"; }
  catch (e) { attempts.contentInCard = e.code; }
  try { core.addCard({ id: "../evil", goal: "g" }); attempts.badId = "ACCEPTED-BUG"; }
  catch (e) { attempts.badId = e.code; }
  core.addCard({ id: "big", goal: "g ".repeat(240), estCost: 1 });
  try { core.packCard("big"); attempts.oversized = "ACCEPTED-BUG"; }
  catch (e) { attempts.oversized = e.code; }
  core.addCard({ id: "noev", goal: "g", estCost: 1 });
  core.start("noev");
  try { core.complete("noev"); attempts.completeNoEvidence = "ACCEPTED-BUG"; }
  catch (e) { attempts.completeNoEvidence = e.code; }
  core.addEvidence("noev", { kind: "result", summary: "real" });
  const chainBefore = core.verifyEvidenceChain();
  core.state.evidence[0].summary = "tampered";
  const chainAfter = core.verifyEvidenceChain();
  record("malicious_inputs_fail_closed",
    !Object.values(attempts).includes("ACCEPTED-BUG") &&
    chainBefore === true && chainAfter === false,
    { attempts, chainBefore, chainAfterTamper: chainAfter });
}

// 6. Simulated network interruption: executor throws transient error.
//    Current Core has NO retry: card fails, dependents blocked (documented gap).
{
  const core = new Core({ budgetCap: 100 });
  core.addCard({ id: "net", goal: "fetch simulated", estCost: 1 });
  core.addCard({ id: "after", goal: "dep", deps: ["net"], estCost: 1 });
  let calls = 0;
  const rep = await core.runAll(async () => {
    calls++;
    throw new Error("ECONNRESET simulated");
  }, { maxParallel: 2 });
  record("network_interruption_no_retry_gap",
    rep.failed.includes("net") && rep.blocked.includes("after") && calls === 1,
    { calls, failed: rep.failed, blocked: rep.blocked,
      gap: "no built-in retry/backoff in current Core; caller must re-add card" });
}

// 7. Budget limit: no cap => no start; cap exhausted => fail-closed,
//    overrun recorded not hidden.
{
  const noCap = new Core({});
  noCap.addCard({ id: "n", goal: "g", estCost: 1 });
  const repNoCap = await noCap.runAll(async () => ev("x"), { maxParallel: 1 });
  const capped = new Core({ budgetCap: 2 });
  capped.addCard({ id: "c1", goal: "g", estCost: 2 });
  capped.addCard({ id: "c2", goal: "g", estCost: 2 });
  const repCapped = await capped.runAll(async (p) => ev(`done ${p.id}`),
    { maxParallel: 1 });
  record("budget_limit_fail_closed",
    repNoCap.failed.includes("n") &&
    repCapped.done.length === 1 && repCapped.failed.length === 1 &&
    capped.budgetView().spent <= 2,
    { noCapFailed: repNoCap.failed, cappedDone: repCapped.done,
      cappedFailed: repCapped.failed, budget: capped.budgetView() });
}

// 8. Duplicate / unknown dependency / self-dependency rejected at add time.
{
  const core = new Core({ budgetCap: 10 });
  core.addCard({ id: "d", goal: "g" });
  const attempts = {};
  try { core.addCard({ id: "d", goal: "g" }); attempts.duplicate = "ACCEPTED-BUG"; }
  catch (e) { attempts.duplicate = e.code; }
  try { core.addCard({ id: "e", goal: "g", deps: ["ghost"] }); attempts.unknownDep = "ACCEPTED-BUG"; }
  catch (e) { attempts.unknownDep = e.code; }
  try { core.addCard({ id: "f", goal: "g", deps: ["f"] }); attempts.selfDep = "ACCEPTED-BUG"; }
  catch (e) { attempts.selfDep = e.code; }
  record("duplicate_unknown_self_dep_rejected",
    !Object.values(attempts).includes("ACCEPTED-BUG"), attempts);
}

process.stdout.write(JSON.stringify({
  challenges: results,
  passed: results.filter((r) => r.pass).length,
  total: results.length,
}, null, 2) + "\n");

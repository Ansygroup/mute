// Synthetic-data tests for the Mute core slice. Run: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { Core, CoreError, normalize, canonical, digest } from "../src/core.mjs";

let clock = 1000;
const now = () => ++clock;
const fresh = (opts = {}) => new Core({ budgetCap: 100, now, ...opts });
const code = (fn) => {
  try { fn(); } catch (e) { assert.ok(e instanceof CoreError); return e.code; }
  throw new Error("expected throw");
};

// --- cards & small context ---------------------------------------------------

test("card rejects embedded input content; references only", () => {
  const c = fresh();
  assert.equal(code(() => c.addCard({ id: "a", goal: "g", inputs: [{ ref: "f", content: "x" }] })), "INPUT_CONTENT");
  const card = c.addCard({ id: "a", goal: "g", inputs: [{ ref: "file:report.md", hash: "abc", bytes: 10 }] });
  assert.equal(card.status, "pending");
});

test("deps must exist first; self-dep and duplicates rejected", () => {
  const c = fresh();
  assert.equal(code(() => c.addCard({ id: "b", goal: "g", deps: ["missing"] })), "NO_DEP");
  assert.equal(code(() => c.addCard({ id: "b", goal: "g", deps: ["b"] })), "SELF_DEP");
  c.addCard({ id: "a", goal: "g" });
  assert.equal(code(() => c.addCard({ id: "a", goal: "g" })), "DUP_CARD");
});

test("packCard carries dep evidence digests only and enforces byte limit", () => {
  const c = fresh({ cardContextLimit: 400 });
  c.addCard({ id: "a", goal: "first", estCost: 1 });
  c.addCard({ id: "b", goal: "second", deps: ["a"], estCost: 1 });
  c.start("a");
  c.addEvidence("a", { kind: "test-run", summary: "3/3 passed", ref: "out.txt" });
  c.complete("a");
  const packet = c.packCard("b");
  assert.equal(packet.depEvidence[0].evidence[0].summary, "3/3 passed");
  assert.ok(packet.bytes <= 400);
  assert.ok(!JSON.stringify(packet).includes("content"));

  const tiny = fresh({ cardContextLimit: 256 });
  tiny.addCard({ id: "x", goal: "g".repeat(300) });
  assert.equal(code(() => tiny.packCard("x")), "CONTEXT_OVER");
  assert.equal(code(() => tiny.start("x")), "CONTEXT_OVER"); // before any spend
  assert.equal(tiny.budgetView().reserved, 0);
});

// --- budget --------------------------------------------------------------------

test("no cap means no start (fail-closed)", () => {
  const c = new Core({ now });
  c.addCard({ id: "a", goal: "g", estCost: 1 });
  assert.equal(code(() => c.start("a")), "BUDGET_NO_CAP");
  assert.equal(c.cardView("a").status, "pending");
});

test("reservation respects hard cap; settle frees the remainder", () => {
  const c = fresh({ budgetCap: 10 });
  c.addCard({ id: "a", goal: "g", estCost: 7 });
  c.addCard({ id: "b", goal: "g", estCost: 7 });
  c.start("a");
  assert.equal(code(() => c.start("b")), "BUDGET_OVER");
  c.addEvidence("a", { kind: "note", summary: "done" });
  c.complete("a", { actualCost: 3 });
  assert.deepEqual(c.budgetView(), { cap: 10, reserved: 0, spent: 3, available: 7, overrun: 0 });
  c.start("b"); // now fits
  assert.equal(c.budgetView().reserved, 7);
});

test("overrun actual spend is recorded explicitly, not hidden", () => {
  const c = fresh({ budgetCap: 5 });
  c.addCard({ id: "a", goal: "g", estCost: 5 });
  c.start("a");
  c.addEvidence("a", { kind: "note", summary: "done" });
  c.complete("a", { actualCost: 8 });
  assert.equal(c.budgetView().overrun, 3);
  assert.equal(code(() => c.setBudgetCap(6)), "CAP_BELOW_COMMITTED");
  c.setBudgetCap(20);
  assert.equal(c.budgetView().available, 12);
});

// --- evidence ------------------------------------------------------------------

test("done requires evidence; chain verifies and detects tampering", () => {
  const c = fresh();
  c.addCard({ id: "a", goal: "g", estCost: 1 });
  c.start("a");
  assert.equal(code(() => c.complete("a")), "NO_EVIDENCE");
  const e1 = c.addEvidence("a", { kind: "test-run", summary: "ok" });
  const e2 = c.addEvidence("a", { kind: "file", summary: "wrote out", ref: "out.md" });
  assert.equal(e2.prev, e1.hash);
  assert.equal(c.verifyEvidenceChain(), true);
  c.complete("a");
  c.state.evidence[0].summary = "forged";
  assert.equal(c.verifyEvidenceChain(), false);
});

// --- cancellation ----------------------------------------------------------------

test("cancelling a pending card cascades to dependents only", () => {
  const c = fresh();
  c.addCard({ id: "a", goal: "g" });
  c.addCard({ id: "b", goal: "g", deps: ["a"] });
  c.addCard({ id: "c", goal: "g", deps: ["b"] });
  c.addCard({ id: "free", goal: "g" });
  const r = c.cancel("a", "no longer needed");
  assert.deepEqual(r.cascaded.sort(), ["b", "c"]);
  assert.equal(c.cardView("free").status, "pending");
  assert.deepEqual(c.readyCards(), ["free"]);
});

test("cancelling a running card fires token, blocks complete, releases hold", () => {
  const c = fresh({ budgetCap: 10 });
  c.addCard({ id: "a", goal: "g", estCost: 4 });
  c.addCard({ id: "b", goal: "g", deps: ["a"] });
  const token = c.start("a");
  let fired = null;
  token.onCancel((reason) => { fired = reason; });
  assert.equal(c.cancel("a", "stop").status, "cancelling");
  assert.equal(fired, "stop");
  assert.equal(token.cancelled, true);
  assert.equal(code(() => c.complete("a")), "BAD_STATE");
  const r = c.finishCancel("a", { actualCost: 1 });
  assert.deepEqual(r.cascaded, ["b"]);
  assert.equal(c.cardView("b").status, "cancelled");
  assert.deepEqual(c.budgetView(), { cap: 10, reserved: 0, spent: 1, available: 9, overrun: 0 });
});

// --- runAll ------------------------------------------------------------------------

test("runAll: parallel waves, failure blocks only dependents, partial is honest", async () => {
  const c = fresh({ budgetCap: 100 });
  for (const id of ["a", "b", "bad"]) c.addCard({ id, goal: id, estCost: 2 });
  c.addCard({ id: "child", goal: "child", deps: ["bad"], estCost: 2 });
  c.addCard({ id: "join", goal: "join", deps: ["a", "b"], estCost: 2 });
  const report = await c.runAll(async (packet) => {
    if (packet.id === "bad") throw new Error("boom");
    return { evidence: { kind: "note", summary: `${packet.id} ok` }, actualCost: 1 };
  }, { maxParallel: 3 });
  assert.deepEqual(report.done.sort(), ["a", "b", "join"]);
  assert.deepEqual(report.failed, ["bad"]);
  assert.deepEqual(report.blocked, ["child"]);
  assert.equal(report.partial, true);
  assert.equal(report.budget.spent, 3);
  assert.equal(c.verifyEvidenceChain(), true);
});

test("runAll: executor without evidence fails the card, no done claim", async () => {
  const c = fresh();
  c.addCard({ id: "a", goal: "g", estCost: 1 });
  const report = await c.runAll(async () => ({ actualCost: 1 }));
  assert.deepEqual(report.failed, ["a"]);
  assert.match(c.cardView("a").outcome.reason, /NO_EVIDENCE/);
});

test("runAll: cancellation during execution settles as cancelled", async () => {
  const c = fresh({ budgetCap: 10 });
  c.addCard({ id: "a", goal: "g", estCost: 3 });
  c.addCard({ id: "b", goal: "g", deps: ["a"], estCost: 3 });
  const report = await c.runAll(async (packet, token) => {
    c.cancel(packet.id, "user stopped it");
    token.throwIfCancelled();
    return { evidence: { kind: "note", summary: "unreachable" } };
  });
  assert.deepEqual(report.cancelled, ["a"]);
  assert.equal(c.cardView("b").status, "cancelled");
  assert.equal(c.budgetView().reserved, 0);
});

test("runAll: budget exhaustion fails the card before execution", async () => {
  const c = fresh({ budgetCap: 1 });
  c.addCard({ id: "a", goal: "g", estCost: 5 });
  let ran = false;
  const report = await c.runAll(async () => { ran = true; return { evidence: { kind: "note", summary: "x" } }; });
  assert.equal(ran, false);
  assert.deepEqual(report.failed, ["a"]);
  assert.match(c.cardView("a").outcome.reason, /BUDGET_OVER/);
});

// --- memory --------------------------------------------------------------------------

test("memory requires source; recall is capped, sourced, Arabic-normalised", () => {
  const c = fresh();
  assert.equal(code(() => c.remember({ id: "m1", text: "x", source: "" })), "BAD_TEXT");
  c.remember({ id: "pref", text: "أنسي يفضّل التقارير القصيرة كل ١٠ دقائق", source: "Ansy, chat 2026-12-26" });
  c.remember({ id: "other", text: "unrelated synthetic note", source: "synthetic" });
  const hits = c.recall("التقارير 10");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, "pref");
  assert.equal(hits[0].source, "Ansy, chat 2026-12-26");
  assert.equal(normalize("الإعداداتُ"), "الاعدادات");
});

test("supersede bumps version and keeps only a hash of the old text", () => {
  const c = fresh();
  c.remember({ id: "m", text: "old synthetic fact", source: "s1" });
  const v2 = c.remember({ id: "m", text: "new synthetic fact", source: "s2" });
  assert.equal(v2.version, 2);
  assert.equal(v2.supersedes, digest("old synthetic fact"));
  assert.ok(!JSON.stringify(c.snapshot()).includes("old synthetic fact"));
  assert.equal(c.recall("synthetic fact")[0].text, "new synthetic fact");
});

test("forget erases content from state and snapshot; tombstone remains", () => {
  const c = fresh();
  c.remember({ id: "secret-note", text: "synthetic forget-me text", source: "synthetic" });
  const tomb = c.forget("secret-note");
  assert.equal(tomb.forgotten, true);
  assert.equal(c.recall("forget-me").length, 0);
  const raw = JSON.stringify(c.snapshot());
  assert.ok(!raw.includes("forget-me"));
  const restored = Core.restore(c.snapshot(), { now });
  assert.equal(restored.recall("forget-me").length, 0);
});

// --- snapshot ---------------------------------------------------------------------------

test("snapshot/restore round-trips; corruption refused; running restarts as pending", () => {
  const c = fresh({ budgetCap: 50 });
  c.addCard({ id: "a", goal: "g", estCost: 5 });
  c.addCard({ id: "b", goal: "g", estCost: 5 });
  c.start("a");
  c.addEvidence("a", { kind: "note", summary: "done" });
  c.complete("a", { actualCost: 2 });
  c.start("b"); // still running at snapshot time
  const snap = c.snapshot();
  const restored = Core.restore(snap, { now });
  assert.equal(restored.cardView("a").status, "done");
  assert.equal(restored.cardView("b").status, "pending"); // executor did not survive
  assert.equal(restored.budgetView().reserved, 0); // hold released
  assert.equal(restored.budgetView().spent, 2);
  assert.equal(restored.verifyEvidenceChain(), true);

  const forged = structuredClone(snap);
  forged.state.budget.spent = 0;
  assert.equal(code(() => Core.restore(forged, { now })), "CORRUPT_SNAPSHOT");
});

test("canonical/digest are key-order independent", () => {
  assert.equal(digest({ b: 1, a: [2, { d: 4, c: 3 }] }), digest({ a: [2, { c: 3, d: 4 }], b: 1 }));
  assert.equal(canonical({ a: 1 }), '{"a":1}');
});

test("summary reports counts with denominators", async () => {
  const c = fresh();
  c.addCard({ id: "a", goal: "g", estCost: 1 });
  c.addCard({ id: "b", goal: "g", estCost: 1 });
  await c.runAll(async (p) => ({ evidence: { kind: "note", summary: p.id } }), { maxParallel: 1 });
  const s = c.summary();
  assert.equal(s.cards.done, 2);
  assert.equal(s.evidence, 2);
  assert.ok(s.rev > 0);
});

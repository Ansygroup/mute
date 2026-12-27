// Synthetic tests only; stand-in executors, temp dirs inside this folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FileStore, ConflictError, CorruptStoreError } from "../src/store.mjs";
import { CleanBaseRuntime } from "../src/runtime.mjs";

const here = dirname(fileURLToPath(import.meta.url));
async function tmp(t) {
  const dir = await mkdtemp(join(here, ".tmp-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, "state.json");
}
async function runtime(t, cap = 100) {
  const path = await tmp(t);
  const rt = await new CleanBaseRuntime(path).open();
  await rt.setBudgetCap(cap);
  return { rt, path };
}
const ok = (cost = 1) => async () => ({ actualCost: cost, evidence: "ref:synthetic" });

test("store: transaction persists and survives reopen (restart)", async (t) => {
  const path = await tmp(t);
  const a = new FileStore(path, { n: 0 });
  await a.open();
  await a.transact((d) => { d.n = 41; });
  const b = new FileStore(path, { n: 0 });
  await b.open();
  assert.equal((await b.read()).data.n, 41);
  assert.equal((await b.read()).rev, 1);
});

test("store: CAS conflict writes nothing", async (t) => {
  const path = await tmp(t);
  const s = new FileStore(path, { n: 0 });
  await s.open();
  const { rev } = await s.read();
  await s.transact((d) => { d.n = 1; }, { expectedRev: rev });
  await assert.rejects(
    s.transact((d) => { d.n = 2; }, { expectedRev: rev }),
    ConflictError,
  );
  assert.equal((await s.read()).data.n, 1);
});

test("store: concurrent CAS on same rev - exactly one wins", async (t) => {
  const path = await tmp(t);
  const s = new FileStore(path, { n: 0 });
  await s.open();
  const { rev } = await s.read();
  const results = await Promise.allSettled([
    s.transact((d) => { d.n = 1; }, { expectedRev: rev }),
    s.transact((d) => { d.n = 2; }, { expectedRev: rev }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
});

test("store: mutator throwing rolls back (rev and data unchanged)", async (t) => {
  const path = await tmp(t);
  const s = new FileStore(path, { n: 7 });
  await s.open();
  const before = await s.read();
  await assert.rejects(s.transact((d) => { d.n = 99; throw new Error("boom"); }));
  assert.deepEqual(await s.read(), before);
});

test("store: corrupt file throws, never silently resets", async (t) => {
  const path = await tmp(t);
  const s = new FileStore(path, { n: 1 });
  await s.open();
  const raw = JSON.parse(await readFile(path, "utf8"));
  raw.data.n = 999; // tamper without fixing checksum
  await writeFile(path, JSON.stringify(raw));
  await assert.rejects(new FileStore(path, { n: 0 }).open(), CorruptStoreError);
});

test("store: orphan temp file does not affect committed state", async (t) => {
  const path = await tmp(t);
  const s = new FileStore(path, { n: 3 });
  await s.open();
  await writeFile(join(dirname(path), ".state.json.dead.tmp"), "torn garbage");
  const b = new FileStore(path, { n: 0 });
  await b.open();
  assert.equal((await b.read()).data.n, 3);
  assert.ok((await readdir(dirname(path))).some((f) => f.endsWith(".tmp")));
});

test("store: read returns a copy, mutation by caller does not leak", async (t) => {
  const path = await tmp(t);
  const s = new FileStore(path, { n: 1 });
  await s.open();
  (await s.read()).data.n = 555;
  assert.equal((await s.read()).data.n, 1);
});

test("budget: reserve over hard cap is refused before start", async (t) => {
  const { rt } = await runtime(t, 10);
  await rt.reserve("a", 8);
  await assert.rejects(rt.reserve("b", 3), /hard cap/);
  await rt.settle("a", 5); // releases 3
  await rt.reserve("b", 5);
  const snap = await rt.snapshot();
  assert.equal(snap.budget.spent, 5);
});

test("budget: no cap set means fail-closed", async (t) => {
  const path = await tmp(t);
  const rt = await new CleanBaseRuntime(path).open();
  await assert.rejects(rt.reserve("x", 1), /fail-closed/);
});

test("budget: overrun is flagged and cap still holds (unpaid recorded)", async (t) => {
  const { rt } = await runtime(t, 10);
  await rt.reserve("a", 4);
  const settled = await rt.settle("a", 25);
  assert.equal(settled.status, "settled-overrun");
  assert.equal(settled.overrun, 21);
  assert.equal(settled.charged, 10);
  assert.equal(settled.unpaid, 15);
  assert.equal((await rt.snapshot()).budget.spent, 10);
});

test("memory: versioned, sourced, Arabic-normalized recall, forget tombstones", async (t) => {
  const { rt, path } = await runtime(t);
  await assert.rejects(rt.putMemory("m1", { text: "x" }), /source/);
  assert.equal(await rt.putMemory("m1", {
    text: "الاجتماع يوم الأحد", source: { kind: "chat", ref: "synthetic-1" },
  }), 1);
  assert.equal(await rt.putMemory("m1", {
    text: "الاجتماع يوم الاثنين", source: { kind: "chat", ref: "synthetic-2" },
  }), 2);
  const hits = await rt.recall("الاجتماع الاثنين");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].version, 2);
  assert.equal(hits[0].source.ref, "synthetic-2");
  await rt.forgetMemory("m1");
  assert.equal((await rt.recall("الاجتماع")).length, 0);
  // forgotten content is gone from disk, not just hidden
  assert.ok(!(await readFile(path, "utf8")).includes("الاثنين"));
});

test("approvals: hash-bound single use; drift voids permanently", async (t) => {
  const { rt } = await runtime(t);
  const action = { kind: "send", to: "synthetic", text: "hi", amountMinor: 100, currency: "USD" };
  await rt.requestApproval("a1", action);
  await assert.rejects(rt.consumeApproval("a1", action), /not usable/); // pending
  await rt.decideApproval("a1", true);
  await assert.rejects(rt.consumeApproval("a1", { ...action, amountMinor: 101 }), /drifted/);
  await assert.rejects(rt.consumeApproval("a1", action), /not usable/); // voided
  await rt.requestApproval("a2", action);
  await rt.decideApproval("a2", true);
  await rt.consumeApproval("a2", action);
  await assert.rejects(rt.consumeApproval("a2", action), /not usable/); // reuse
});

test("approvals: concurrent consume - exactly one succeeds", async (t) => {
  const { rt } = await runtime(t);
  const action = { kind: "publish", ref: "synthetic" };
  await rt.requestApproval("a1", action);
  await rt.decideApproval("a1", true);
  const results = await Promise.allSettled([
    rt.consumeApproval("a1", action),
    rt.consumeApproval("a1", action),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
});

test("approvals: expired approval cannot be consumed", async (t) => {
  const { rt } = await runtime(t);
  const action = { kind: "send", ref: "x" };
  await rt.requestApproval("a1", action, { ttlMs: -1 });
  await rt.decideApproval("a1", true);
  await assert.rejects(rt.consumeApproval("a1", action), /expired/);
  assert.equal((await rt.snapshot()).approvals.a1.status, "expired");
});

test("kernel: DAG reserves, runs ready nodes, persists receipts across restart", async (t) => {
  const { rt, path } = await runtime(t, 100);
  const order = [];
  const result = await rt.runDag("run1", [
    { id: "a", cost: 10 },
    { id: "b", cost: 10, deps: ["a"] },
    { id: "c", cost: 10 },
  ], async (node) => {
    order.push(node.id);
    return { actualCost: 6, evidence: `ref:${node.id}` };
  });
  assert.equal(result.status, "done");
  assert.ok(order.indexOf("a") < order.indexOf("b"));
  const reopened = await new CleanBaseRuntime(path).open();
  const snap = await reopened.snapshot();
  assert.equal(snap.runs.run1.status, "done");
  assert.equal(snap.budget.spent, 18);
  assert.equal(snap.receipts.filter((r) => r.kind === "node").length, 3);
});

test("kernel: no evidence means not done; dependents blocked, independents finish", async (t) => {
  const { rt } = await runtime(t, 100);
  const result = await rt.runDag("run1", [
    { id: "a", cost: 5 },
    { id: "b", cost: 5, deps: ["a"] },
    { id: "c", cost: 5 },
  ], async (node) =>
    node.id === "a" ? { actualCost: 5 } : { actualCost: 5, evidence: "ref:x" });
  assert.equal(result.status, "partial");
  assert.deepEqual(result.nodes, { a: "failed", b: "blocked", c: "done" });
  // b never reserved: only a and c spent
  assert.equal((await rt.snapshot()).budget.spent, 10);
});

test("kernel: budget cap stops a node before its executor runs", async (t) => {
  const { rt } = await runtime(t, 8);
  let ran = false;
  const result = await rt.runDag("run1", [{ id: "a", cost: 10 }], async () => {
    ran = true;
    return { actualCost: 1, evidence: "ref:x" };
  });
  assert.equal(ran, false);
  assert.equal(result.nodes.a, "failed");
  assert.match((await rt.snapshot()).runs.run1.nodes.a.reason, /hard cap/);
});

test("kernel: duplicate runId refused (no double-spend on retry); cycle refused", async (t) => {
  const { rt } = await runtime(t, 100);
  await rt.runDag("run1", [{ id: "a", cost: 1 }], ok());
  await assert.rejects(rt.runDag("run1", [{ id: "a", cost: 1 }], ok()), /double-spend/);
  await assert.rejects(
    rt.runDag("run2", [
      { id: "a", cost: 1, deps: ["b"] },
      { id: "b", cost: 1, deps: ["a"] },
    ], ok()),
    /cycle/,
  );
});

test("kernel: executor failure settles reserved cost and fails honestly", async (t) => {
  const { rt } = await runtime(t, 100);
  const result = await rt.runDag("run1", [{ id: "a", cost: 7 }], async () => {
    throw new Error("stand-in exploded");
  });
  assert.equal(result.status, "failed");
  assert.equal((await rt.snapshot()).budget.spent, 7);
});

test("wiring: memory + budget + approval + DAG share one durable state", async (t) => {
  const { rt, path } = await runtime(t, 50);
  await rt.putMemory("pref", {
    text: "يفضل الرد المختصر", source: { kind: "chat", ref: "synthetic" },
  });
  const action = { kind: "external", ref: "synthetic-send" };
  await rt.requestApproval("ap", action);
  await rt.decideApproval("ap", true);
  const result = await rt.runDag("run1", [{ id: "send", cost: 5 }], async () => {
    await rt.consumeApproval("ap", action); // gate inside the node
    const [hit] = await rt.recall("المختصر");
    return { actualCost: 5, evidence: `ref:memory-v${hit.version}` };
  });
  assert.equal(result.status, "done");
  const reopened = await new CleanBaseRuntime(path).open();
  const snap = await reopened.snapshot();
  assert.equal(snap.approvals.ap.status, "consumed");
  assert.equal(snap.runs.run1.nodes.send.evidence, "ref:memory-v1");
  assert.equal(snap.budget.spent, 5);
});

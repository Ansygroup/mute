// Synthetic-data tests only; temp dirs live under this folder and are removed.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  FakeClock, IdGenerator, LocalSandbox, SandboxError,
  createLocalStack, createModelDriver,
} from "../src/index.mjs";

const here = dirname(fileURLToPath(import.meta.url));
async function tmp(t) {
  const dir = await mkdtemp(join(here, ".tmp-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("clock/id: fake clock advances, ids unique + deterministic with fixed suffix", () => {
  const clock = new FakeClock(1_700_000_000_000);
  assert.equal(clock.nowIso(), "2023-11-14T22:13:20.000Z");
  clock.advance(60_000);
  assert.equal(clock.nowMs(), 1_700_000_060_000);
  assert.throws(() => clock.advance(-1), TypeError);
  const ids = new IdGenerator({ prefix: "mute", suffix: "test" });
  assert.equal(ids.next("run"), "mute-run-1-test");
  assert.equal(ids.next("run"), "mute-run-2-test");
  const real = new IdGenerator();
  assert.notEqual(real.next(), real.next());
});

test("model stand-in: deterministic, bounded, env-selected, keys refused", async () => {
  const m = createModelDriver({ env: {} });
  const a = await m.complete({ prompt: "synthetic prompt" });
  const b = await m.complete({ prompt: "synthetic prompt" });
  assert.deepEqual(a, b);
  assert.match(a.text, /^\[stand-in standin-1\]/);
  assert.ok(a.usageUnits > 0 && a.evidence.ref.startsWith("model:standin-1:"));
  await assert.rejects(m.complete({ prompt: "x".repeat(400), maxUnits: 10 }), /over maxUnits/);
  const echo = createModelDriver({ env: { MUTE_MODEL_DRIVER: "echo" } });
  assert.equal((await echo.complete({ prompt: "hi" })).text, "hi");
  assert.throws(() => createModelDriver({ env: { MUTE_MODEL_DRIVER: "https://example.invalid" } }), /unknown/);
  assert.throws(() => createModelDriver({ env: { MUTE_MODEL_API_KEY: "synthetic" } }), /no keys/);
  const injected = createModelDriver({ injected: { complete: async () => ({ text: "injected" }) } });
  assert.equal((await injected.complete({})).text, "injected");
});

test("sandbox files: write/read/list inside, escapes and symlinks refused", async (t) => {
  const dir = await tmp(t);
  const sb = await new LocalSandbox(join(dir, "work")).open();
  const w = await sb.writeText("a/b.txt", "synthetic\n");
  assert.equal(w.bytes, 10);
  assert.equal((await sb.readText("a/b.txt")).text, "synthetic\n");
  assert.deepEqual((await sb.list("a")).names, ["b.txt"]);
  await assert.rejects(sb.writeText("../escape.txt", "x"), SandboxError);
  await assert.rejects(sb.readText("/etc/hostname"), SandboxError);
  await assert.rejects(sb.readText("a/../../escape.txt"), SandboxError);
  await mkdir(join(dir, "outside"));
  await writeFile(join(dir, "outside", "secret.txt"), "synthetic-secret");
  await symlink(join(dir, "outside"), join(dir, "work", "link"));
  await assert.rejects(sb.readText("link/secret.txt"), /symlink escapes/);
  await assert.rejects(sb.writeText("link/new.txt", "x"), /symlink escapes/);
  await assert.rejects(sb.writeText("big.txt", "x".repeat(300_000)), /over .* bytes/);
});

test("sandbox shell: allowlist only, literal args, confined paths, scrubbed env", async (t) => {
  const dir = await tmp(t);
  const sb = await new LocalSandbox(join(dir, "work")).open();
  await sb.writeText("n.txt", "one\ntwo\n");
  assert.equal((await sb.run("wc", ["-l", "n.txt"])).stdout.trim().split(/\s+/)[0], "2");
  assert.equal((await sb.run("echo", ["a; rm -rf /"])).stdout, "a; rm -rf /\n"); // literal, no shell
  await assert.rejects(sb.run("rm", ["n.txt"]), /not allowed/);
  await assert.rejects(sb.run("node", ["-e", "1"]), /not allowed/);
  await assert.rejects(sb.run("cat", ["../outside.txt"]), SandboxError);
  await assert.rejects(sb.run("cat", ["-v", "n.txt"]), /flag refused/);
  process.env.SYNTHETIC_SECRET_FOR_TEST = "should-not-leak";
  try {
    const r = await sb.run("echo", ["ok"]);
    assert.ok(!r.stdout.includes("should-not-leak"));
  } finally { delete process.env.SYNTHETIC_SECRET_FOR_TEST; }
});

test("wiring: DAG over real drivers, budget+evidence persisted across reopen", async (t) => {
  const dir = await tmp(t);
  const opts = {
    storePath: join(dir, "state.json"),
    workDir: join(dir, "work"),
    env: { MUTE_MODEL_DRIVER: "standin" },
    clock: new FakeClock(1_700_000_000_000),
    ids: new IdGenerator({ prefix: "mute", suffix: "test" }),
    budgetCap: 500,
  };
  const stack = await createLocalStack(opts);
  const run = await stack.run([
    { id: "stamp", kind: "clock", cost: 1 },
    { id: "think", kind: "model", cost: 100, prompt: "synthetic task", deps: ["stamp"] },
    { id: "save", kind: "file.write", cost: 1, path: "out.txt", text: "synthetic output\n", deps: ["think"] },
    { id: "count", kind: "shell", cost: 1, command: "wc", args: ["-c", "out.txt"], deps: ["save"] },
  ]);
  assert.equal(run.runId, "mute-run-1-test");
  assert.equal(run.status, "done");
  const snap = await stack.runtime.snapshot();
  assert.ok(snap.budget.spent > 0 && snap.budget.spent <= 500);
  for (const n of Object.values(snap.runs[run.runId].nodes)) assert.ok(n.evidence.ref);
  assert.match(snap.runs[run.runId].nodes.stamp.evidence.ref, /2023-11-14T22:13:20/);

  // Reopen (restart): run + spend survive; duplicate runId cannot double-spend.
  const again = await createLocalStack({ ...opts, budgetCap: null });
  const snap2 = await again.runtime.snapshot();
  assert.equal(snap2.runs[run.runId].status, "done");
  assert.equal(snap2.budget.spent, snap.budget.spent);
  await assert.rejects(
    again.run([{ id: "x", kind: "clock", cost: 1 }], { runId: run.runId }),
    /run exists/,
  );
});

test("wiring: sandbox escape inside DAG fails the node, dependents blocked", async (t) => {
  const dir = await tmp(t);
  const stack = await createLocalStack({
    storePath: join(dir, "state.json"), workDir: join(dir, "work"), budgetCap: 100,
  });
  const run = await stack.run([
    { id: "bad", kind: "file.write", cost: 1, path: "../escape.txt", text: "x" },
    { id: "after", kind: "clock", cost: 1, deps: ["bad"] },
    { id: "free", kind: "clock", cost: 1 },
  ]);
  assert.equal(run.status, "partial");
  assert.deepEqual(run.nodes, { bad: "failed", after: "blocked", free: "done" });
});

test("wiring: budget cap stops a model node before it runs", async (t) => {
  const dir = await tmp(t);
  const stack = await createLocalStack({
    storePath: join(dir, "state.json"), workDir: join(dir, "work"), budgetCap: 5,
  });
  const run = await stack.run([
    { id: "think", kind: "model", cost: 100, prompt: "synthetic" },
  ]);
  assert.equal(run.status, "failed");
  const snap = await stack.runtime.snapshot();
  assert.equal(snap.budget.spent, 0);
  assert.match(snap.runs[run.runId].nodes.think.reason, /hard cap/);
});

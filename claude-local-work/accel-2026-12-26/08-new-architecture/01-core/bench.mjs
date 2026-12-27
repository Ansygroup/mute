// Synthetic micro-benchmark only: in-memory operations on this machine.
// It says nothing about model, network, disk, or Ansy's device speed.
import { Core } from "./src/core.mjs";

const N = 5000;
const core = new Core({ budgetCap: 1e9 });
let t = performance.now();
for (let i = 0; i < N; i++) {
  core.addCard({ id: `c${i}`, goal: `synthetic card ${i}`, inputs: [{ ref: `file:${i}.md` }], estCost: 1 });
}
console.log(`addCard x${N}: ${(performance.now() - t).toFixed(1)} ms`);

t = performance.now();
const report = await core.runAll(
  async (p) => ({ evidence: { kind: "note", summary: `${p.id} ok` }, actualCost: 1 }),
  { maxParallel: 64 },
);
console.log(`runAll x${N} (stand-in executor): ${(performance.now() - t).toFixed(1)} ms, done=${report.done.length}`);

for (let i = 0; i < N; i++) {
  core.remember({ id: `m${i}`, text: `synthetic memory entry number ${i} about reports`, source: "bench" });
}
t = performance.now();
for (let i = 0; i < 100; i++) core.recall("memory reports", { limit: 5 });
console.log(`recall x100 over ${N} entries: ${(performance.now() - t).toFixed(1)} ms`);

t = performance.now();
const snap = core.snapshot();
console.log(`snapshot: ${(performance.now() - t).toFixed(1)} ms, ${JSON.stringify(snap).length} bytes JSON`);
console.log(`evidence chain valid: ${core.verifyEvidenceChain()} (${core.state.evidence.length} records)`);

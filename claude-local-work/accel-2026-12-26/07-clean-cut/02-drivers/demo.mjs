// Actual local run, synthetic data only. Writes under ./demo-work and
// ./demo-state.json next to this file; prints the persisted result.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLocalStack } from "./src/index.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const stack = await createLocalStack({
  storePath: join(here, "demo-state.json"),
  workDir: join(here, "demo-work"),
  env: { MUTE_MODEL_DRIVER: process.env.MUTE_MODEL_DRIVER || "standin" },
  budgetCap: 1000,
});

const run = await stack.run([
  { id: "stamp", kind: "clock", cost: 1 },
  { id: "think", kind: "model", cost: 100, prompt: "synthetic demo: summarise the plan", deps: ["stamp"] },
  { id: "save", kind: "file.write", cost: 1, path: "notes/plan.txt", text: "synthetic plan\nline two\n", deps: ["think"] },
  { id: "count", kind: "shell", cost: 1, command: "wc", args: ["-l", "notes/plan.txt"], deps: ["save"] },
  { id: "read", kind: "file.read", cost: 1, path: "notes/plan.txt", deps: ["save"] },
]);
console.log("run:", JSON.stringify(run));
const snap = await stack.runtime.snapshot();
console.log("budget:", JSON.stringify({ cap: snap.budget.cap, spent: snap.budget.spent }));
console.log("evidence:", JSON.stringify(
  Object.fromEntries(Object.entries(snap.runs[run.runId].nodes).map(([k, v]) => [k, v.evidence?.ref ?? v.status])),
));
console.log("model driver:", stack.drivers.model.kind, stack.drivers.model.name);

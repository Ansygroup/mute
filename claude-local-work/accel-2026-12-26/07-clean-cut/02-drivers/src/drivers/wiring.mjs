// Original wiring (2026-12-26): local drivers -> clean-base runtime.
// Single local user (Ansy): no tenants, no migration, no legacy compat.
// A DAG node names a driver kind; the executor runs it through the driver
// and returns real evidence + actual cost, so the runtime's budget
// reserve/settle and no-evidence-no-done rules apply to real local work.
// No per-command approval inside the sandbox (standing decision); the
// confinement + allowlist in sandbox.mjs is the boundary here.
import { CleanBaseRuntime } from "../base/runtime.mjs";
import { createClockId } from "./clock-id.mjs";
import { createModelDriver } from "./model.mjs";
import { LocalSandbox } from "./sandbox.mjs";

const bytesCost = (bytes) => Math.max(1, Math.ceil(bytes / 1024));

/** Node shapes: {id, deps?, cost, kind, ...payload}
 *  kind "model"      {prompt, maxUnits?}
 *  kind "file.write" {path, text}   "file.read" {path}   "file.list" {path?}
 *  kind "shell"      {command, args?}
 *  kind "clock"      {}  -> stamps now + a fresh id (cheap, deterministic in tests)
 */
export function createDriverExecutor({ model, sandbox, clock, ids }) {
  return async function executor(node) {
    switch (node.kind) {
      case "model": {
        const r = await model.complete({ prompt: node.prompt, maxUnits: node.maxUnits ?? node.cost });
        return { evidence: r.evidence, actualCost: r.usageUnits, output: r.text };
      }
      case "file.write": {
        const r = await sandbox.writeText(node.path, node.text);
        return { evidence: r.evidence, actualCost: bytesCost(r.bytes), output: r.sha256 };
      }
      case "file.read": {
        const r = await sandbox.readText(node.path);
        return { evidence: r.evidence, actualCost: bytesCost(r.bytes), output: r.text };
      }
      case "file.list": {
        const r = await sandbox.list(node.path ?? ".");
        return { evidence: r.evidence, actualCost: 1, output: r.names.join("\n") };
      }
      case "shell": {
        const r = await sandbox.run(node.command, node.args ?? []);
        return { evidence: r.evidence, actualCost: 1, output: r.stdout };
      }
      case "clock": {
        const stamp = { at: clock.nowIso(), id: ids.next("stamp") };
        return { evidence: { ref: `clock:${stamp.id}:${stamp.at}` }, actualCost: 1, output: JSON.stringify(stamp) };
      }
      default:
        throw new Error(`unknown node kind: ${node.kind}`);
    }
  };
}

/**
 * One-call local stack: durable clean-base store + drivers + executor.
 * env selects the model stand-in (see model.mjs); injected drivers win.
 */
export async function createLocalStack({
  storePath,
  workDir,
  env = {},
  model = null,
  sandbox = null,
  clock = undefined,
  ids = undefined,
  budgetCap = null,
} = {}) {
  if (!storePath) throw new TypeError("storePath required");
  if (!workDir && !sandbox) throw new TypeError("workDir required");
  const runtime = await new CleanBaseRuntime(storePath).open();
  const drivers = {
    model: createModelDriver({ env, injected: model }),
    sandbox: sandbox ?? (await new LocalSandbox(workDir).open()),
    ...createClockId({ clock, ids }),
  };
  if (budgetCap !== null) await runtime.setBudgetCap(budgetCap);
  const executor = createDriverExecutor(drivers);
  return {
    runtime,
    drivers,
    executor,
    /** Run nodes as one DAG; runId defaults to a fresh generated id. */
    async run(nodes, { runId = drivers.ids.next("run"), ...opts } = {}) {
      return runtime.runDag(runId, nodes, executor, opts);
    },
  };
}

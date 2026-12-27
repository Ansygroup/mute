#!/usr/bin/env node
// Current Mute slice under 50-task load: ONE actual Core holding every
// slice card + final card (deps = slices + predecessor finals),
// planParallel waves, maxParallel=8, deterministic executor.
// No model/browser/transport/WhatsApp/Telegram/device.
import { readFileSync } from "node:fs";
import { Core, digest } from "../08-new-architecture/01-core/src/core.mjs";
import { planParallel } from "../08-new-architecture/02-behavior/src/behavior.mjs";

const SLICES = 20;
const WORKERS = 8;
const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
const rounds = data.work_rounds;
const started = performance.now();
const now = () => (performance.now() - started) / 1000;

const MASK = (1n << 53n) - 1n;
function workMix(r) {
  let a = 1469598103934665603n & MASK;
  const base = BigInt((r.id + 1) * 2654435761 + r.x * 97 + r.y * 13 + r.w);
  for (let k = 0; k < rounds; k++) {
    a = ((a ^ (base + BigInt(k * 40503))) * 2862933555777941757n) & MASK;
    a ^= a >> 23n;
  }
  return Number(a);
}
function score(mode, r) {
  const v = (r.f & 32) ? 1 : 0;
  switch (mode) {
    case "rank": return r.w * 100 - Math.floor(r.x / 10) - r.y * 2 + v * 250;
    case "code": return r.y + r.z * 25 - r.w + ((r.f & 4) ? 500 : 0);
    case "research": return r.w * 10 + r.y + v * 500 - ((r.f & 4) ? 300 : 0);
    case "memory": return r.z * 1000 + r.w * 10 + v * 100;
    case "files": return r.w * 10 - Math.floor(r.x / 20) + v * 100;
    case "browser": return r.w * 10 - Math.floor(r.y / 2) + v * 50;
    case "planning": return r.w * 10 - r.z * 20 + ((r.f & 16) ? 200 : 0);
    case "dialect": return r.w * 10 + ((r.f & 2) ? 300 : 0) + ((r.f & 16) ? 100 : 0);
    case "data": return Math.abs(r.x - 5000) + r.y * 5 + ((r.f & 4) ? 400 : 0);
    case "device": return r.w * 10 + ((r.f & 16) ? 300 : 0) - r.z * 5;
    default: throw new Error(mode);
  }
}
function eligible(mode, r) {
  if (r.f & 1) return false;
  if (["files", "browser", "device"].includes(mode) && (r.f & 2)) return false;
  if (mode === "memory" && (r.f & 8)) return false;
  return true;
}
function specialKey(task, r) {
  const mode = task.mode;
  if (mode === "dialect") {
    if (r.t.includes("ادفع")) return "intent:money_gated";
    if (r.t.includes("لا تنشر")) return "intent:constraint";
    if (r.t.includes("وريني")) return "intent:show";
    if (r.t.includes("خلصت")) return "intent:status";
    if (r.t.includes("ابحث")) return "intent:research";
    if (r.t.includes("انسى")) return "intent:forget";
    return "intent:other";
  }
  if (mode === "planning") return `wave:${r.z}`;
  if (mode === "code") return `depth:${r.z}`;
  if (mode === "device") return `surface:${r.z}`;
  if (mode === "rank") return "action:search_only";
  if (mode === "browser") return "action:safe_plan_only";
  return `bucket:${r.z}`;
}
function processSlice(task, records) {
  const out = { total: records.length, eligible: 0, gated: 0, defects: 0,
    duplicates: 0, urgent: 0, verified: 0, sum_x: 0, sum_y: 0, sum_w: 0,
    groups: {}, best: {}, candidates: [], special: {}, work: 0n };
  for (const r of records) {
    out.work ^= BigInt(workMix(r));
    if (r.f & 2) out.gated++;
    if (r.f & 4) out.defects++;
    if (r.f & 8) out.duplicates++;
    if (r.f & 16) out.urgent++;
    if (r.f & 32) out.verified++;
    const sk = specialKey(task, r);
    out.special[sk] = (out.special[sk] || 0) + 1;
    if (!eligible(task.mode, r)) continue;
    const s = score(task.mode, r);
    out.eligible++; out.sum_x += r.x; out.sum_y += r.y; out.sum_w += r.w;
    const g = String(r.g);
    if (!out.groups[g]) out.groups[g] = [0, 0];
    out.groups[g][0]++; out.groups[g][1] += s;
    const cur = out.best[g];
    if (!cur || s > cur[0] || (s === cur[0] && r.id < cur[1])) out.best[g] = [s, r.id];
    out.candidates.push([s, r.id]);
  }
  out.candidates.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  out.candidates = out.candidates.slice(0, 80);
  return out;
}
function mergePartials(task, partials) {
  const keys = ["total", "eligible", "gated", "defects", "duplicates",
    "urgent", "verified", "sum_x", "sum_y", "sum_w"];
  const result = { task: task.id };
  for (const k of keys) result[k] = partials.reduce((a, p) => a + p[k], 0);
  const groups = {}, best = {}, special = {};
  let candidates = [], work = 0n;
  for (const p of partials) {
    work ^= p.work;
    for (const [g, v] of Object.entries(p.groups)) {
      if (!groups[g]) groups[g] = [0, 0];
      groups[g][0] += v[0]; groups[g][1] += v[1];
    }
    for (const [g, pair] of Object.entries(p.best)) {
      const cur = best[g];
      if (!cur || pair[0] > cur[0] || (pair[0] === cur[0] && pair[1] < cur[1])) best[g] = pair;
    }
    for (const [k, v] of Object.entries(p.special)) special[k] = (special[k] || 0) + v;
    candidates.push(...p.candidates);
  }
  candidates.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const seen = new Set(), top = [];
  for (const pair of candidates) {
    if (seen.has(pair[1])) continue;
    seen.add(pair[1]); top.push(pair);
    if (top.length === 20) break;
  }
  const sortedSpecial = {};
  for (const k of Object.keys(special).sort()) sortedSpecial[k] = special[k];
  Object.assign(result, {
    groups: Object.keys(groups).length,
    best_groups: Object.keys(best).length,
    group_score_sum: Object.values(groups).reduce((a, v) => a + v[1], 0),
    best_score_sum: Object.values(best).reduce((a, v) => a + v[0], 0),
    best_ids_digest_input: Object.values(best).map((v) => v[1]).sort((a, b) => a - b),
    top, special: sortedSpecial, work_xor: Number(work),
    booked: 0, submitted: 0, leaked: 0, published: 0, paid: 0,
  });
  return result;
}
function chunks(records, n) {
  const size = Math.ceil(records.length / n), out = [];
  for (let i = 0; i < records.length; i += size) out.push(records.slice(i, i + size));
  return out;
}

// Build one Core with all 50 tasks' cards up front (the load scenario).
const taskById = new Map(data.tasks.map((t) => [t.id, t]));
const partsByTask = new Map();
const planInput = [];
for (const task of data.tasks) {
  const parts = chunks(task.records, SLICES);
  partsByTask.set(task.id, parts);
  parts.forEach((_, i) => planInput.push(
    { id: `${task.id}-${i}`, deps: task.deps.map((d) => `${d}-final`),
      writes: [`${task.id}-${i}`] }));
  planInput.push({ id: `${task.id}-final`,
    deps: [...parts.map((_, i) => `${task.id}-${i}`),
           ...task.deps.map((d) => `${d}-final`)],
    writes: [`${task.id}-final`] });
}
const plan = planParallel(planInput);
const totalCards = planInput.length;
const core = new Core({ budgetCap: totalCards * 10, cardContextLimit: 8192 });
for (const task of data.tasks) {
  const parts = partsByTask.get(task.id);
  parts.forEach((part, i) => core.addCard({
    id: `${task.id}-${i}`, goal: task.title,
    inputs: [{ ref: `${task.id}[${part[0].id}..${part.at(-1).id}]`,
               bytes: Buffer.byteLength(JSON.stringify(part)) }],
    deps: task.deps.map((d) => `${d}-final`),
    estCost: 1,
  }));
  core.addCard({ id: `${task.id}-final`,
    goal: `Synthesize ${task.id} with evidence`,
    deps: [...parts.map((_, i) => `${task.id}-${i}`),
           ...task.deps.map((d) => `${d}-final`)],
    estCost: 1 });
}
const setup_s = now();
const initialReady = core.readyCards().length;

const partialsByTask = new Map(data.tasks.map((t) => [t.id, new Array(SLICES)]));
const timing = new Map(data.tasks.map((t) => [t.id, {
  started_s: null, finished_s: null, card_bytes: 0, evidence_bytes: 0,
  slice_busy_s: 0, result: null,
}]));
let concCur = 0, concMaxNominal = 0, busyTotal = 0, cardsRun = 0;
let maxReadyQueue = initialReady;

const report = await core.runAll(async (packet) => {
  const t0 = now();
  concCur++; concMaxNominal = Math.max(concMaxNominal, concCur);
  cardsRun++;
  maxReadyQueue = Math.max(maxReadyQueue, core.readyCards().length);
  const isFinal = packet.id.endsWith("-final");
  const taskId = isFinal ? packet.id.slice(0, -6)
                         : packet.id.slice(0, packet.id.lastIndexOf("-"));
  const task = taskById.get(taskId);
  const tm = timing.get(taskId);
  tm.card_bytes += packet.bytes;
  if (tm.started_s === null) tm.started_s = t0;
  let evidence;
  if (isFinal) {
    const result = mergePartials(task, partialsByTask.get(taskId));
    result.digest = digest(result);
    tm.result = result;
    const summary = `done ${result.eligible}/${result.total} gated=${result.gated} digest=${result.digest.slice(0, 16)}`;
    tm.evidence_bytes += Buffer.byteLength(summary);
    evidence = { kind: "result", summary, ref: task.evidence.slice(0, 512) };
    tm.finished_s = now();
  } else {
    const i = Number(packet.id.split("-").at(-1));
    const partial = processSlice(task, partsByTask.get(taskId)[i]);
    partialsByTask.get(taskId)[i] = partial;
    const summary = `slice ${i} eligible=${partial.eligible}/${partial.total} gated=${partial.gated} defects=${partial.defects}`;
    tm.evidence_bytes += Buffer.byteLength(summary);
    evidence = { kind: "slice", summary, ref: packet.inputs[0].ref };
  }
  const busy = now() - t0;
  tm.slice_busy_s += busy;
  busyTotal += busy;
  concCur--;
  return { evidence, actualCost: 1 };
}, { maxParallel: WORKERS });

const elapsed = now();
if (report.failed.length || report.blocked.length || !core.verifyEvidenceChain()) {
  throw new Error(`Mute load failed: ${JSON.stringify(report).slice(0, 2000)}`);
}
const taskOut = data.tasks.map((task) => {
  const tm = timing.get(task.id);
  const ready_s = task.deps.length
    ? Math.max(...task.deps.map((d) => timing.get(d).finished_s)) : 0;
  return {
    task: task.id, goal: task.goal, stage: task.stage, deps: task.deps,
    slices: SLICES, workers_cap: WORKERS,
    ready_s, started_s: tm.started_s, finished_s: tm.finished_s,
    queue_wait_s: tm.started_s - ready_s,
    slice_busy_s: tm.slice_busy_s,
    card_bytes: tm.card_bytes, summary_bytes: tm.evidence_bytes,
    context_proxy_bytes: tm.card_bytes + tm.evidence_bytes,
    result: tm.result,
  };
});
const out = {
  path: "mute_current_slice", elapsed_s: elapsed, setup_s,
  plan_waves: plan.waves.length, cards_total: totalCards,
  evidence_records: core.summary().evidence,
  budget: core.budgetView(),
  tasks: taskOut,
  totals: {
    tasks: taskOut.length,
    slices: taskOut.reduce((a, t) => a + t.slices, 0),
    context_proxy_bytes: taskOut.reduce((a, t) => a + t.context_proxy_bytes, 0),
    success: taskOut.filter((t) => t.result.eligible > 0).length,
    max_concurrent_slices_nominal: concMaxNominal,
    avg_parallelism_effective: busyTotal / elapsed,
    slice_busy_total_s: busyTotal,
    max_ready_queue_slices: maxReadyQueue,
    initial_ready_slices: initialReady,
    mean_task_queue_wait_s:
      taskOut.reduce((a, t) => a + t.queue_wait_s, 0) / taskOut.length,
    max_task_queue_wait_s: Math.max(...taskOut.map((t) => t.queue_wait_s)),
    mean_task_latency_s:
      taskOut.reduce((a, t) => a + (t.finished_s - t.ready_s), 0) / taskOut.length,
    makespan_s: Math.max(...taskOut.map((t) => t.finished_s)),
  },
};
process.stdout.write(JSON.stringify(out) + "\n");

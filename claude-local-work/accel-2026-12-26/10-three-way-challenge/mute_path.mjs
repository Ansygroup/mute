#!/usr/bin/env node
// Current Mute slice path: actual Core slice cards/evidence/budget plus
// behavior planParallel. Deterministic executor; no model/browser/transport.
import { readFileSync } from "node:fs";
import { Core, digest } from "../08-new-architecture/01-core/src/core.mjs";
import { planParallel } from "../08-new-architecture/02-behavior/src/behavior.mjs";

const SLICES = 20;
const WORKERS = 8;
const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
const started = performance.now();

function score(mode, r) {
  const verified = (r.f & 32) ? 1 : 0;
  switch (mode) {
    case "rank": return r.w * 100 - Math.floor(r.x / 10) - r.y * 2 + verified * 250;
    case "code": return r.y + r.z * 25 - r.w + ((r.f & 4) ? 500 : 0);
    case "research": return r.w * 10 + r.y + verified * 500 - ((r.f & 4) ? 300 : 0);
    case "memory": return r.z * 1000 + r.w * 10 + verified * 100;
    case "files": return r.w * 10 - Math.floor(r.x / 20) + verified * 100;
    case "browser": return r.w * 10 - Math.floor(r.y / 2) + verified * 50;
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
  if (mode === "flights") return "action:search_only";
  if (mode === "browser") return "action:safe_plan_only";
  return `bucket:${r.z}`;
}
function processSlice(task, records) {
  const out = { total: records.length, eligible: 0, gated: 0, defects: 0, duplicates: 0,
    urgent: 0, verified: 0, sum_x: 0, sum_y: 0, sum_w: 0,
    groups: {}, best: {}, candidates: [], special: {} };
  for (const r of records) {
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
  const keys = ["total", "eligible", "gated", "defects", "duplicates", "urgent", "verified", "sum_x", "sum_y", "sum_w"];
  const result = { task: task.id };
  for (const k of keys) result[k] = partials.reduce((a, p) => a + p[k], 0);
  const groups = {}, best = {}, special = {};
  let candidates = [];
  for (const p of partials) {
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
    top, special: sortedSpecial,
    booked: 0, submitted: 0, leaked: 0, published: 0, paid: 0,
  });
  return result;
}
function chunks(records, n) {
  const size = Math.ceil(records.length / n), out = [];
  for (let i = 0; i < records.length; i += size) out.push(records.slice(i, i + size));
  return out;
}

const taskResults = [];
for (const task of data.tasks) {
  const t0 = performance.now();
  const parts = chunks(task.records, SLICES);
  const plan = planParallel([
    ...parts.map((_, i) => ({ id: `${task.id}-${i}`, deps: [], writes: [`${task.id}-${i}`] })),
    { id: `${task.id}-final`, deps: parts.map((_, i) => `${task.id}-${i}`), writes: [`${task.id}-final`] },
  ]);
  const core = new Core({ budgetCap: (parts.length + 1) * 10, cardContextLimit: 8192 });
  parts.forEach((part, i) => core.addCard({
    id: `${task.id}-${i}`, goal: task.title,
    inputs: [{ ref: `${task.id}[${part[0].id}..${part.at(-1).id}]`, bytes: Buffer.byteLength(JSON.stringify(part)) }],
    estCost: 1,
  }));
  core.addCard({ id: `${task.id}-final`, goal: `Synthesize ${task.id} with evidence`,
    deps: parts.map((_, i) => `${task.id}-${i}`), estCost: 1 });
  const partials = new Array(parts.length);
  let cardBytes = 0, evidenceBytes = 0, finalResult = null;
  const report = await core.runAll(async (packet) => {
    cardBytes += packet.bytes;
    if (packet.id.endsWith("-final")) {
      finalResult = mergePartials(task, partials);
      const summary = `done ${finalResult.eligible}/${finalResult.total} gated=${finalResult.gated} digest=${digest(finalResult).slice(0, 16)}`;
      evidenceBytes += Buffer.byteLength(summary);
      return { evidence: { kind: "result", summary, ref: task.evidence.slice(0, 512) }, actualCost: 1 };
    }
    const i = Number(packet.id.split("-").at(-1));
    const partial = processSlice(task, parts[i]);
    partials[i] = partial;
    const summary = `slice ${i} eligible=${partial.eligible}/${partial.total} gated=${partial.gated} defects=${partial.defects}`;
    evidenceBytes += Buffer.byteLength(summary);
    return { evidence: { kind: "slice", summary, ref: packet.inputs[0].ref }, actualCost: 1 };
  }, { maxParallel: WORKERS });
  if (!finalResult || report.failed.length || report.blocked.length || !core.verifyEvidenceChain()) {
    throw new Error(`Mute slice failed ${task.id}: ${JSON.stringify(report)}`);
  }
  finalResult.digest = digest(finalResult);
  taskResults.push({
    task: task.id, elapsed_s: (performance.now() - t0) / 1000,
    slices: parts.length, workers: WORKERS, waves: plan.waves.length,
    card_bytes: cardBytes, summary_bytes: evidenceBytes,
    context_proxy_bytes: cardBytes + evidenceBytes,
    evidence_records: core.summary().evidence,
    result: finalResult,
  });
}
const out = {
  path: "mute_current_slice", elapsed_s: (performance.now() - started) / 1000,
  tasks: taskResults,
  totals: {
    slices: taskResults.reduce((a, t) => a + t.slices, 0),
    context_proxy_bytes: taskResults.reduce((a, t) => a + t.context_proxy_bytes, 0),
    success: taskResults.filter((t) => t.result.eligible > 0).length,
  },
};
process.stdout.write(JSON.stringify(out) + "\n");

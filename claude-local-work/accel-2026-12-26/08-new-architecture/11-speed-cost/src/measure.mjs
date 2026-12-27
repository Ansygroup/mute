// mute-measure — original local acceptance meter for Mute speed/cost/context.
// Node stdlib only, zero dependencies. Written from scratch 2026-12-26.
//
// Input JSON:
// {
//   "label": "string",
//   "synthetic": true|false,               // required; synthetic can never claim production
//   "pricing_microusd_per_1m": {           // required if any cost ceiling is set
//     "input": n, "cached_input": n?, "output": n },
//   "ceilings": { ... },                   // see CRITERIA.md; absent ceiling = not checked,
//                                          // but a set ceiling with missing data = BREACH (fail-closed)
//   "before": { "build": {...}?, "tasks": [task...] },
//   "after":  { "build": {...}?, "tasks": [task...] }
// }
// task: { task_id, first_response_ms, wall_ms,
//         model_usage: { input_tokens, output_tokens, cached_input_tokens? },
//         context_bytes?, slice_card_bytes: [ints], approval_cards,
//         approval_cards_critical?, success: "pass"|"partial"|"fail" }
// build: { binary_bytes, rss_idle_bytes, startup_cold_ms: [samples], sidecar_spawn_ms: [samples]? }
//
// Exit codes: 0 = all set ceilings pass, 1 = ceiling breach, 2 = invalid input.
// Tokens come only from model_usage as recorded by the provider/driver.
// This tool never estimates tokens from text.

import { readFileSync } from 'node:fs';

export class Invalid extends Error {}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isInt = (v) => Number.isInteger(v) && v >= 0;

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Nearest-rank percentile: p95 of n samples is the ceil(0.95*n)-th smallest.
export function percentile(xs, p) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[rank - 1];
}

function checkTask(t, where) {
  if (!t || typeof t !== 'object') throw new Invalid(`${where}: task not an object`);
  if (typeof t.task_id !== 'string' || !t.task_id) throw new Invalid(`${where}: task_id missing`);
  for (const f of ['first_response_ms', 'wall_ms']) {
    if (!isNum(t[f])) throw new Invalid(`${where}/${t.task_id}: ${f} must be a number >= 0`);
  }
  const u = t.model_usage;
  if (!u || typeof u !== 'object') {
    throw new Invalid(`${where}/${t.task_id}: model_usage missing — tokens are never estimated`);
  }
  if (!isInt(u.input_tokens) || !isInt(u.output_tokens)) {
    throw new Invalid(`${where}/${t.task_id}: model_usage input/output tokens must be integers >= 0`);
  }
  const cached = u.cached_input_tokens ?? 0;
  if (!isInt(cached) || cached > u.input_tokens) {
    throw new Invalid(`${where}/${t.task_id}: cached_input_tokens must be an integer <= input_tokens`);
  }
  if (t.context_bytes !== undefined && !isInt(t.context_bytes)) {
    throw new Invalid(`${where}/${t.task_id}: context_bytes must be an integer >= 0`);
  }
  if (!Array.isArray(t.slice_card_bytes) || !t.slice_card_bytes.every(isInt)) {
    throw new Invalid(`${where}/${t.task_id}: slice_card_bytes must be an array of integers >= 0`);
  }
  if (!isInt(t.approval_cards)) throw new Invalid(`${where}/${t.task_id}: approval_cards must be an integer >= 0`);
  const crit = t.approval_cards_critical ?? 0;
  if (!isInt(crit) || crit > t.approval_cards) {
    throw new Invalid(`${where}/${t.task_id}: approval_cards_critical must be an integer <= approval_cards`);
  }
  if (!['pass', 'partial', 'fail'].includes(t.success)) {
    throw new Invalid(`${where}/${t.task_id}: success must be pass|partial|fail`);
  }
}

function checkBuild(b, where) {
  if (b === undefined) return;
  if (!b || typeof b !== 'object') throw new Invalid(`${where}: build not an object`);
  for (const f of ['binary_bytes', 'rss_idle_bytes']) {
    if (b[f] !== undefined && !isInt(b[f])) throw new Invalid(`${where}: build.${f} must be an integer >= 0`);
  }
  for (const f of ['startup_cold_ms', 'sidecar_spawn_ms']) {
    if (b[f] !== undefined && (!Array.isArray(b[f]) || !b[f].every(isNum))) {
      throw new Invalid(`${where}: build.${f} must be an array of numbers >= 0`);
    }
  }
}

export function taskCostMicrousd(t, pricing) {
  if (!pricing) return null;
  const u = t.model_usage;
  const cached = u.cached_input_tokens ?? 0;
  const pCached = pricing.cached_input ?? pricing.input;
  return ((u.input_tokens - cached) * pricing.input
    + cached * pCached
    + u.output_tokens * pricing.output) / 1e6;
}

export function summarize(variant, pricing) {
  const tasks = variant.tasks;
  const n = tasks.length;
  const pass = tasks.filter((t) => t.success === 'pass').length;
  const partial = tasks.filter((t) => t.success === 'partial').length;
  const costs = pricing ? tasks.map((t) => taskCostMicrousd(t, pricing)) : null;
  const totalCost = costs ? costs.reduce((a, b) => a + b, 0) : null;
  const cardBytes = tasks.flatMap((t) => t.slice_card_bytes);
  const ctx = tasks.filter((t) => t.context_bytes !== undefined).map((t) => t.context_bytes);
  const b = variant.build ?? {};
  return {
    n,
    pass,
    partial,
    fail: n - pass - partial,
    pass_rate: n ? pass / n : null,
    // Declared weighting: partial = 0.5. Strict pass_rate is always shown beside it.
    success_weighted: n ? (pass + 0.5 * partial) / n : null,
    first_response_ms: { median: median(tasks.map((t) => t.first_response_ms)), p95: percentile(tasks.map((t) => t.first_response_ms), 95) },
    wall_ms: { median: median(tasks.map((t) => t.wall_ms)), p95: percentile(tasks.map((t) => t.wall_ms), 95) },
    tokens_per_task: {
      median: median(tasks.map((t) => t.model_usage.input_tokens + t.model_usage.output_tokens)),
      p95: percentile(tasks.map((t) => t.model_usage.input_tokens + t.model_usage.output_tokens), 95),
      input_median: median(tasks.map((t) => t.model_usage.input_tokens)),
      output_median: median(tasks.map((t) => t.model_usage.output_tokens)),
      cached_input_median: median(tasks.map((t) => t.model_usage.cached_input_tokens ?? 0)),
    },
    context_bytes: ctx.length === n
      ? { median: median(ctx), p95: percentile(ctx, 95) }
      : { median: null, p95: null, present: ctx.length },
    cost_microusd: totalCost === null ? null : {
      total: totalCost,
      per_task_median: median(costs),
      // All spend (including failures) divided by strictly passed tasks.
      per_successful_task: pass > 0 ? totalCost / pass : Infinity,
    },
    approval_cards: {
      per_task_median: median(tasks.map((t) => t.approval_cards)),
      per_task_max: n ? Math.max(...tasks.map((t) => t.approval_cards)) : null,
      noncritical_per_task_max: n
        ? Math.max(...tasks.map((t) => t.approval_cards - (t.approval_cards_critical ?? 0))) : null,
      total: tasks.reduce((a, t) => a + t.approval_cards, 0),
    },
    slice_card_bytes: {
      count: cardBytes.length,
      max: cardBytes.length ? Math.max(...cardBytes) : null,
      p95: percentile(cardBytes, 95),
    },
    build: {
      binary_bytes: b.binary_bytes ?? null,
      rss_idle_bytes: b.rss_idle_bytes ?? null,
      startup_cold_ms: b.startup_cold_ms?.length
        ? { median: median(b.startup_cold_ms), p95: percentile(b.startup_cold_ms, 95), samples: b.startup_cold_ms.length }
        : null,
      sidecar_spawn_ms: b.sidecar_spawn_ms?.length
        ? { median: median(b.sidecar_spawn_ms), p95: percentile(b.sidecar_spawn_ms, 95), samples: b.sidecar_spawn_ms.length }
        : null,
    },
  };
}

const pctChange = (before, after) =>
  (before === null || after === null || before === 0) ? null : ((after - before) / before) * 100;

// Ceiling keys (all optional; a set ceiling with missing data breaches):
//   min_tasks_per_variant, first_response_median_ms, first_response_p95_ms,
//   wall_median_ms, wall_p95_ms, tokens_median_per_task, tokens_p95_per_task,
//   context_bytes_median, context_bytes_p95,
//   cost_per_successful_task_microusd, approval_cards_median_per_task,
//   approval_cards_noncritical_max_per_task, slice_card_bytes_max, slice_card_bytes_p95,
//   binary_bytes, rss_idle_bytes, startup_cold_median_ms, startup_cold_p95_ms,
//   sidecar_spawn_p95_ms,
//   max_success_drop_pp (after pass_rate may fall at most this many points vs before),
//   min_token_median_reduction_pct, min_cost_per_success_reduction_pct,
//   min_first_response_median_reduction_pct
export function evaluate(input) {
  if (!input || typeof input !== 'object') throw new Invalid('input not an object');
  if (typeof input.synthetic !== 'boolean') {
    throw new Invalid('synthetic flag is required (true|false) — unlabelled data is refused');
  }
  for (const side of ['before', 'after']) {
    if (!input[side] || !Array.isArray(input[side].tasks) || !input[side].tasks.length) {
      throw new Invalid(`${side}.tasks must be a non-empty array`);
    }
    input[side].tasks.forEach((t) => checkTask(t, side));
    checkBuild(input[side].build, side);
    const ids = input[side].tasks.map((t) => t.task_id);
    if (new Set(ids).size !== ids.length) throw new Invalid(`${side}: duplicate task_id`);
  }
  const beforeIds = new Set(input.before.tasks.map((t) => t.task_id));
  const afterIds = new Set(input.after.tasks.map((t) => t.task_id));
  const unpaired = [...beforeIds].filter((id) => !afterIds.has(id))
    .concat([...afterIds].filter((id) => !beforeIds.has(id)));
  if (unpaired.length) {
    throw new Invalid(`unpaired task_ids (before/after must run the same frozen set): ${unpaired.join(', ')}`);
  }
  const pricing = input.pricing_microusd_per_1m ?? null;
  if (pricing !== null) {
    for (const f of ['input', 'output']) {
      if (!isNum(pricing[f])) throw new Invalid(`pricing_microusd_per_1m.${f} must be a number >= 0`);
    }
    if (pricing.cached_input !== undefined && !isNum(pricing.cached_input)) {
      throw new Invalid('pricing_microusd_per_1m.cached_input must be a number >= 0');
    }
  }
  const ceilings = input.ceilings ?? {};
  const before = summarize(input.before, pricing);
  const after = summarize(input.after, pricing);
  const breaches = [];
  const cap = (key, value, label) => {
    if (ceilings[key] === undefined) return;
    if (value === null || value === undefined) {
      breaches.push(`${label}: ceiling ${ceilings[key]} set but data missing (fail-closed)`);
    } else if (value > ceilings[key]) {
      breaches.push(`${label}: ${round(value)} > ceiling ${ceilings[key]}`);
    }
  };
  if (ceilings.min_tasks_per_variant !== undefined
      && Math.min(before.n, after.n) < ceilings.min_tasks_per_variant) {
    breaches.push(`sample size: ${Math.min(before.n, after.n)} tasks/variant < required ${ceilings.min_tasks_per_variant} (median/p95 not claimable)`);
  }
  cap('first_response_median_ms', after.first_response_ms.median, 'first_response median ms');
  cap('first_response_p95_ms', after.first_response_ms.p95, 'first_response p95 ms');
  cap('wall_median_ms', after.wall_ms.median, 'wall median ms');
  cap('wall_p95_ms', after.wall_ms.p95, 'wall p95 ms');
  cap('tokens_median_per_task', after.tokens_per_task.median, 'tokens/task median');
  cap('tokens_p95_per_task', after.tokens_per_task.p95, 'tokens/task p95');
  cap('context_bytes_median', after.context_bytes.median, 'context bytes median');
  cap('context_bytes_p95', after.context_bytes.p95, 'context bytes p95');
  cap('cost_per_successful_task_microusd',
    after.cost_microusd ? after.cost_microusd.per_successful_task : null,
    'cost per successful task microUSD');
  cap('approval_cards_median_per_task', after.approval_cards.per_task_median, 'approval cards/task median');
  cap('approval_cards_noncritical_max_per_task', after.approval_cards.noncritical_per_task_max,
    'noncritical approval cards/task max');
  cap('slice_card_bytes_max', after.slice_card_bytes.max, 'slice card bytes max');
  cap('slice_card_bytes_p95', after.slice_card_bytes.p95, 'slice card bytes p95');
  cap('binary_bytes', after.build.binary_bytes, 'binary bytes');
  cap('rss_idle_bytes', after.build.rss_idle_bytes, 'RSS idle bytes');
  cap('startup_cold_median_ms', after.build.startup_cold_ms?.median ?? null, 'startup cold median ms');
  cap('startup_cold_p95_ms', after.build.startup_cold_ms?.p95 ?? null, 'startup cold p95 ms');
  cap('sidecar_spawn_p95_ms', after.build.sidecar_spawn_ms?.p95 ?? null, 'sidecar spawn p95 ms');

  if (ceilings.max_success_drop_pp !== undefined) {
    const dropPp = (before.pass_rate - after.pass_rate) * 100;
    if (dropPp > ceilings.max_success_drop_pp) {
      breaches.push(`success: pass_rate dropped ${round(dropPp)}pp > allowed ${ceilings.max_success_drop_pp}pp`);
    }
  }
  const reduction = (key, b, a, label) => {
    if (ceilings[key] === undefined) return;
    const change = pctChange(b, a);
    if (change === null) {
      breaches.push(`${label}: required reduction ${ceilings[key]}% but data missing (fail-closed)`);
    } else if (-change < ceilings[key]) {
      breaches.push(`${label}: reduction ${round(-change)}% < required ${ceilings[key]}%`);
    }
  };
  reduction('min_token_median_reduction_pct',
    before.tokens_per_task.median, after.tokens_per_task.median, 'tokens/task median');
  reduction('min_cost_per_success_reduction_pct',
    before.cost_microusd?.per_successful_task ?? null,
    after.cost_microusd?.per_successful_task ?? null, 'cost per successful task');
  reduction('min_first_response_median_reduction_pct',
    before.first_response_ms.median, after.first_response_ms.median, 'first_response median');

  const delta = {
    first_response_median_pct: pctChange(before.first_response_ms.median, after.first_response_ms.median),
    first_response_p95_pct: pctChange(before.first_response_ms.p95, after.first_response_ms.p95),
    wall_median_pct: pctChange(before.wall_ms.median, after.wall_ms.median),
    tokens_median_pct: pctChange(before.tokens_per_task.median, after.tokens_per_task.median),
    context_bytes_median_pct: pctChange(before.context_bytes.median, after.context_bytes.median),
    cost_per_successful_task_pct: pctChange(
      before.cost_microusd?.per_successful_task ?? null,
      after.cost_microusd?.per_successful_task ?? null),
    pass_rate_pp: (after.pass_rate - before.pass_rate) * 100,
    approval_cards_total: after.approval_cards.total - before.approval_cards.total,
  };
  return {
    label: input.label ?? '(unlabelled)',
    synthetic: input.synthetic,
    verdict: breaches.length ? 'FAIL' : 'PASS',
    breaches,
    before,
    after,
    delta_pct: delta,
  };
}

const round = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : String(v));

export function renderText(r) {
  const lines = [];
  lines.push(r.synthetic
    ? 'SYNTHETIC DATA — fixture only, NO production saving/speed claim may be made from this run.'
    : 'REAL DATA (as labelled by the input file) — verify provenance before claiming.');
  lines.push(`label: ${r.label}`);
  lines.push(`verdict: ${r.verdict}`);
  for (const b of r.breaches) lines.push(`  BREACH: ${b}`);
  const row = (name, b, a, d) => lines.push(
    `${name}: before=${b ?? 'n/a'} after=${a ?? 'n/a'}${d !== undefined && d !== null ? ` delta=${round(d)}%` : ''}`);
  row('tasks', r.before.n, r.after.n);
  row('pass_rate', round(r.before.pass_rate), round(r.after.pass_rate));
  row('success_weighted(partial=0.5)', round(r.before.success_weighted), round(r.after.success_weighted));
  row('first_response_ms median', r.before.first_response_ms.median, r.after.first_response_ms.median, r.delta_pct.first_response_median_pct);
  row('first_response_ms p95', r.before.first_response_ms.p95, r.after.first_response_ms.p95, r.delta_pct.first_response_p95_pct);
  row('wall_ms median', r.before.wall_ms.median, r.after.wall_ms.median, r.delta_pct.wall_median_pct);
  row('tokens/task median', r.before.tokens_per_task.median, r.after.tokens_per_task.median, r.delta_pct.tokens_median_pct);
  row('tokens/task p95', r.before.tokens_per_task.p95, r.after.tokens_per_task.p95);
  row('context_bytes median', r.before.context_bytes.median, r.after.context_bytes.median, r.delta_pct.context_bytes_median_pct);
  row('cost/successful microUSD',
    r.before.cost_microusd ? round(r.before.cost_microusd.per_successful_task) : null,
    r.after.cost_microusd ? round(r.after.cost_microusd.per_successful_task) : null,
    r.delta_pct.cost_per_successful_task_pct);
  row('approval_cards total', r.before.approval_cards.total, r.after.approval_cards.total);
  row('slice_card_bytes max', r.before.slice_card_bytes.max, r.after.slice_card_bytes.max);
  row('binary_bytes', r.before.build.binary_bytes, r.after.build.binary_bytes);
  row('rss_idle_bytes', r.before.build.rss_idle_bytes, r.after.build.rss_idle_bytes);
  row('startup_cold_ms median',
    r.before.build.startup_cold_ms?.median ?? null, r.after.build.startup_cold_ms?.median ?? null);
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const path = process.argv[2];
  if (!path) {
    console.error('usage: node src/measure.mjs <input.json> [--json]');
    process.exit(2);
  }
  let input;
  try {
    input = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    console.error(`INVALID: cannot read/parse ${path}: ${e.message}`);
    process.exit(2);
  }
  try {
    const result = evaluate(input);
    console.log(process.argv.includes('--json') ? JSON.stringify(result, null, 2) : renderText(result));
    process.exit(result.verdict === 'PASS' ? 0 : 1);
  } catch (e) {
    if (e instanceof Invalid) {
      console.error(`INVALID: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }
}

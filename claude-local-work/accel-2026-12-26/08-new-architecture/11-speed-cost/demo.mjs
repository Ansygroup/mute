// Deterministic SYNTHETIC fixture generator + runner.
// The "after" numbers are invented to exercise the meter; they are NOT a
// measurement of Mute and prove no saving. Seed fixed for reproducibility.
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

// mulberry32 — tiny deterministic PRNG (public-domain style algorithm).
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ceilings = JSON.parse(
  // read the shipped default ceilings so demo and CRITERIA.md cannot drift
  await import('node:fs').then((fs) => fs.readFileSync(new URL('./ceilings.json', import.meta.url), 'utf8')),
);

function makeTasks(rand, profile) {
  const tasks = [];
  for (let i = 0; i < 40; i++) {
    const scale = 0.6 + rand() * 1.1;
    const input = Math.round(profile.input * scale);
    tasks.push({
      task_id: `synthetic-task-${String(i + 1).padStart(2, '0')}`,
      first_response_ms: Math.round(profile.first * scale),
      wall_ms: Math.round(profile.wall * scale),
      model_usage: {
        input_tokens: input,
        output_tokens: Math.round(profile.output * scale),
        cached_input_tokens: Math.round(input * profile.cachedShare),
      },
      context_bytes: Math.round(profile.context * scale),
      slice_card_bytes: Array.from({ length: profile.cards },
        () => Math.round(profile.cardBytes * (0.5 + rand()))),
      approval_cards: profile.approvals,
      approval_cards_critical: profile.critical,
      success: i % 13 === 12 ? 'partial' : 'pass',
    });
  }
  return tasks;
}

const base = {
  label: 'SYNTHETIC fixture: invented before/after to exercise mute-measure',
  synthetic: true,
  // Invented round pricing for arithmetic only — not any provider's price list.
  pricing_microusd_per_1m: { input: 3_000_000, cached_input: 300_000, output: 15_000_000 },
  ceilings,
  before: {
    build: {
      binary_bytes: 180_000_000, rss_idle_bytes: 420_000_000,
      startup_cold_ms: [2100, 2300, 2400, 2600, 2900], sidecar_spawn_ms: [40, 45, 50, 55, 60],
    },
    tasks: makeTasks(rng(20261226), {
      input: 60_000, output: 4_000, cachedShare: 0.1, first: 3200, wall: 90_000,
      context: 240_000, cards: 4, cardBytes: 9000, approvals: 3, critical: 1,
    }),
  },
  after: {
    build: {
      binary_bytes: 42_000_000, rss_idle_bytes: 160_000_000,
      startup_cold_ms: [700, 800, 850, 950, 1100], sidecar_spawn_ms: [2, 2, 3, 3, 4],
    },
    tasks: makeTasks(rng(20261227), {
      input: 34_000, output: 3_400, cachedShare: 0.55, first: 1400, wall: 55_000,
      context: 90_000, cards: 3, cardBytes: 2600, approvals: 1, critical: 1,
    }),
  },
};

// Breach fixture: same synthetic after, but first response blows the ceiling
// and one slice card embeds far too much. The meter must FAIL (exit 1).
const breach = structuredClone(base);
breach.label = 'SYNTHETIC breach fixture: meter must FAIL';
breach.after.tasks = breach.after.tasks.map((t, i) => ({
  ...t,
  first_response_ms: t.first_response_ms * 4,
  slice_card_bytes: i === 0 ? [64_000] : t.slice_card_bytes,
}));

writeFileSync(new URL('./data/synthetic.json', import.meta.url), JSON.stringify(base, null, 2));
writeFileSync(new URL('./data/breach.json', import.meta.url), JSON.stringify(breach, null, 2));

for (const f of ['data/synthetic.json', 'data/breach.json']) {
  const r = spawnSync(process.execPath, ['src/measure.mjs', f],
    { cwd: new URL('.', import.meta.url).pathname, encoding: 'utf8' });
  console.log(`$ node src/measure.mjs ${f}   (exit ${r.status})`);
  console.log(r.stdout.trim());
  if (r.stderr.trim()) console.log(r.stderr.trim());
  console.log('');
}

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adPlacements,
  unverifiedPlatforms,
  verifiedPlacements,
} from '../src/shared/ad-placements.ts';
import { abSchedule, creativeVariants, splitBudget } from '../src/shared/media-buyer.ts';

// The media buyer's planning math.
// Three parts: a budget split from stated assumptions, creative variants, and an A/B schedule.
// The schedule halves the field each round.

const assumptions = {
  cpmUsd: 10,
  cpcUsd: 1.5,
  cpaUsd: 15,
  source: 'planning assumption, not market data',
};

test('a budget splits into a daily number and estimates that stay marked estimated', () => {
  const plan = splitBudget({ totalUsd: 300, days: 10, assumptions });
  assert.equal(plan.dailyUsd, 30);
  assert.equal(plan.estimated, true);
  assert.equal(plan.impressions, 30_000);
  assert.equal(plan.clicks, 200);
  assert.equal(plan.conversions, 20);
  assert.equal(plan.assumptions.source, 'planning assumption, not market data');
});

test('a budget without assumptions or a source is refused', () => {
  assert.throws(() => splitBudget({ totalUsd: 0, days: 10, assumptions }), /above zero/);
  assert.throws(() => splitBudget({ totalUsd: 300, days: 0, assumptions }), /whole number/);
  assert.throws(() => splitBudget({ totalUsd: 300, days: 2.5, assumptions }), /whole number/);
  assert.throws(
    () => splitBudget({ totalUsd: 300, days: 10, assumptions: { ...assumptions, cpmUsd: 0 } }),
    /cpmUsd/,
  );
  assert.throws(
    () => splitBudget({ totalUsd: 300, days: 10, assumptions: { ...assumptions, source: ' ' } }),
    /needs a source/,
  );
});

test('variants are cut at the limit and carry their angle, hook and ratio', () => {
  const variants = creativeVariants({
    angles: ['price', 'speed'],
    hooks: ['question', 'number'],
    ratios: ['1:1', '9:16'],
    limit: 6,
  });
  assert.equal(variants.length, 6);
  assert.deepEqual(
    variants.map((variant) => variant.id),
    ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'],
  );
  assert.equal(variants[0]?.angle, 'price');
  assert.equal(variants[5]?.ratio, '9:16');
  assert.throws(
    () => creativeVariants({ angles: [], hooks: ['a'], ratios: ['1:1'], limit: 2 }),
    /At least one angle/,
  );
  assert.throws(
    () => creativeVariants({ angles: ['a'], hooks: ['b'], ratios: ['1:1'], limit: 1 }),
    /At least two variants/,
  );
});

test('an A/B schedule halves the field and spends every day', () => {
  const variants = creativeVariants({
    angles: ['a', 'b'],
    hooks: ['1', '2'],
    ratios: ['1:1'],
    limit: 4,
  });
  const rounds = abSchedule({ variants, days: 8 });
  assert.equal(rounds.length, 2);
  assert.deepEqual(
    rounds.map((round) => round.variants.length),
    [4, 2],
  );
  assert.deepEqual(
    rounds.map((round) => round.days),
    [4, 4],
  );
  assert.equal(
    rounds.reduce((total, round) => total + round.days, 0),
    8,
  );
  const odd = abSchedule({ variants: variants.slice(0, 2), days: 7 });
  assert.equal(odd.length, 1);
  assert.equal(odd[0]?.days, 7);
  assert.throws(() => abSchedule({ variants: variants.slice(0, 1), days: 7 }), /two variants/i);
  assert.throws(() => abSchedule({ variants, days: 1 }), /two days/i);
});

test('a placement carries a size only when its vendor page was read', () => {
  const verified = adPlacements.filter((entry) => entry.verified);
  const unverified = adPlacements.filter((entry) => !entry.verified);
  assert.ok(verified.length >= 12);
  for (const entry of verified) {
    assert.ok(entry.source?.startsWith('https://'), `${entry.placement} needs a source`);
    assert.ok((entry.width ?? 0) > 0 && (entry.height ?? 0) > 0, `${entry.placement} needs pixels`);
    assert.ok((entry.maxFileMb ?? 0) > 0, `${entry.placement} needs a file size`);
  }
  for (const entry of unverified) {
    assert.equal(entry.width, null);
    assert.equal(entry.height, null);
    assert.equal(entry.maxFileMb, null);
    assert.equal(entry.source, null);
  }
  assert.deepEqual(unverifiedPlatforms(), ['Meta', 'TikTok', 'X']);
  assert.ok(verifiedPlacements('LinkedIn').every((entry) => entry.platform === 'LinkedIn'));
  assert.equal(verifiedPlacements('Meta').length, 0);
});

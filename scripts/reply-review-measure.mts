/**
 * What the reply review costs, measured on the ten seeded replies.
 *
 * The reply path before this change is `sanitizeAnswer` on the provider's body; after it, the same
 * body goes through `reviewAnswerBody` first. This times both on the same bodies and prints p50 and
 * p100 in milliseconds, so the review's price is a number rather than a claim.
 *
 * Run: npx tsx scripts/reply-review-measure.mts
 */
import { readFileSync } from 'node:fs';
import { sanitizeAnswer } from '../src/server/free-tier/gateway.ts';
import { reviewAnswerBody } from '../src/server/reply-review.ts';

interface Seeded {
  id: string;
  ask: string;
  draft: string;
}

const seeded: Seeded[] = JSON.parse(
  readFileSync(new URL('../tests/fixtures/reply-review/seeded.json', import.meta.url), 'utf8'),
);

const bodies = seeded.map((item) =>
  JSON.stringify({
    id: `upstream-${item.id}`,
    created: 1_765_000_000,
    choices: [{ index: 0, message: { role: 'assistant', content: item.draft } }],
    usage: { prompt_tokens: 20, completion_tokens: 40, total_tokens: 60 },
  }),
);

const ROUNDS = 2_000;

function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * share));
  return sorted[index]!;
}

function time(run: (body: string, index: number) => void): number[] {
  const samples: number[] = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    const body = bodies[round % bodies.length]!;
    const started = performance.now();
    run(body, round % bodies.length);
    samples.push(performance.now() - started);
  }
  return samples;
}

const before = time((body) => {
  sanitizeAnswer(body, 'mute');
});
const after = time((body, index) => {
  const reviewed = reviewAnswerBody(body, seeded[index]!.ask);
  sanitizeAnswer(reviewed.text, 'mute');
});

const report = (name: string, samples: number[]) => {
  console.log(
    `${name}: p50 ${percentile(samples, 0.5).toFixed(4)}ms  p100 ${percentile(samples, 1).toFixed(4)}ms`,
  );
};
report('before (sanitize only)   ', before);
report('after  (review+sanitize) ', after);
console.log(
  `delta p50 ${(percentile(after, 0.5) - percentile(before, 0.5)).toFixed(4)}ms, delta p100 ${(percentile(after, 1) - percentile(before, 1)).toFixed(4)}ms over ${ROUNDS} rounds of ${bodies.length} bodies`,
);

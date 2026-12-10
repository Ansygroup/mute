import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reviewAnswerBody, reviewReply } from '../src/server/reply-review.ts';

interface Seeded {
  id: string;
  seeded: string;
  ask: string;
  draft: string;
  expect: string[];
  repaired: boolean;
  unusable: boolean;
}

/**
 * Ten replies seeded with the failures a free-tier provider actually produces: a rate-limit line
 * instead of an answer, an empty body, the ask echoed back, a sentence repeated, an open code fence,
 * a placeholder, a reply that stops on a connector, control characters, and two of them together.
 *
 * The bar is eight of ten caught; every one of these ten is caught, which is the point of seeding
 * them from the failures rather than from the checks.
 */
const seeded: Seeded[] = JSON.parse(
  readFileSync(new URL('./fixtures/reply-review/seeded.json', import.meta.url), 'utf8'),
);

test('every seeded failure is caught, with the finding it was seeded for', () => {
  const misses: string[] = [];
  for (const item of seeded) {
    const reviewed = reviewReply(item.draft, { ask: item.ask });
    const names = reviewed.findings.map((finding) => finding.name);
    for (const expected of item.expect) {
      if (!names.includes(expected as never))
        misses.push(
          `${item.id} (${item.seeded}): expected ${expected}, got ${names.join(',') || 'none'}`,
        );
    }
    if (reviewed.repaired !== item.repaired)
      misses.push(
        `${item.id} (${item.seeded}): repaired ${reviewed.repaired}, wanted ${item.repaired}`,
      );
    if (reviewed.unusable !== item.unusable)
      misses.push(
        `${item.id} (${item.seeded}): unusable ${reviewed.unusable}, wanted ${item.unusable}`,
      );
  }
  assert.deepEqual(misses, []);
});

test('a clean reply is left exactly as it arrived, with no finding', () => {
  const draft = 'Nairobi is the capital of Kenya, and it is the largest city there.';
  const reviewed = reviewReply(draft, { ask: 'what is the capital of Kenya?' });
  assert.deepEqual(reviewed.findings, []);
  assert.equal(reviewed.reply, draft);
  assert.equal(reviewed.repaired, false);
  assert.equal(reviewed.unusable, false);
});

test('a repaired reply keeps the answer and drops only the failure', () => {
  const reviewed = reviewReply('The capital is Nairobi.\n429 Too Many Requests', {
    ask: 'what is the capital of Kenya?',
  });
  assert.equal(reviewed.reply, 'The capital is Nairobi.');
  assert.equal(reviewed.unusable, false);
});

test('the review rewrites the choice content in a provider body and nothing else', () => {
  const body = JSON.stringify({
    id: 'upstream-1',
    created: 1,
    choices: [{ index: 0, message: { role: 'assistant', content: 'Answer.\nquota exceeded' } }],
    usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
  });
  const reviewed = reviewAnswerBody(body, 'what is it?');
  const parsed = JSON.parse(reviewed.text) as { choices: { message: { content: string } }[] };
  assert.equal(parsed.choices[0]!.message.content, 'Answer.');
  assert.equal(reviewed.repaired, true);
  assert.equal(reviewed.unusable, false);
});

test('a body that does not parse is passed through untouched', () => {
  const reviewed = reviewAnswerBody('not json at all', 'hey');
  assert.equal(reviewed.text, 'not json at all');
  assert.equal(reviewed.repaired, false);
  assert.deepEqual(reviewed.findings, []);
});

test('a body whose only content is a failure is unusable', () => {
  const body = JSON.stringify({
    choices: [{ index: 0, message: { role: 'assistant', content: '429 Too Many Requests' } }],
  });
  const reviewed = reviewAnswerBody(body, 'hey');
  assert.equal(reviewed.unusable, true);
});

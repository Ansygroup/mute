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

// One test per repair, so a mutation that disables a repair names the test it broke rather than
// Only the seeded set as a whole.
test('control characters are removed and nothing else changes', () => {
  const reviewed = reviewReply('Nairobi\u0007 is the capital.');
  assert.deepEqual(
    reviewed.findings.map((finding) => finding.name),
    ['control-chars'],
  );
  assert.equal(reviewed.reply, 'Nairobi is the capital.');
});

test('a reply with no text is refused', () => {
  const reviewed = reviewReply('   ');
  assert.equal(reviewed.unusable, true);
  assert.ok(reviewed.findings.some((finding) => finding.name === 'empty'));
});

test('the ask echoed back is refused', () => {
  const ask = 'remind me to call the dentist at 5';
  const reviewed = reviewReply(ask, { ask });
  assert.equal(reviewed.unusable, true);
  assert.ok(reviewed.findings.some((finding) => finding.name === 'echoed-ask'));
});

test('a sentence repeated twice is kept once', () => {
  const reviewed = reviewReply('Nairobi is the capital.\nNairobi is the capital.');
  assert.equal(reviewed.reply, 'Nairobi is the capital.');
  assert.ok(reviewed.findings.some((finding) => finding.name === 'repeated-sentence'));
});

test('an open code fence is closed', () => {
  const reviewed = reviewReply('Here:\n```ts\nconst a = 1;');
  assert.equal(reviewed.reply.endsWith('```'), true);
  assert.ok(reviewed.findings.some((finding) => finding.name === 'unclosed-fence'));
});

test('a placeholder is reported and not invented', () => {
  const draft = 'The total was [insert total here].';
  const reviewed = reviewReply(draft);
  assert.ok(reviewed.findings.some((finding) => finding.name === 'placeholder'));
  assert.equal(reviewed.reply, draft);
});

test('a reply that stops on a connector is reported', () => {
  const reviewed = reviewReply('I checked the logs and');
  assert.ok(reviewed.findings.some((finding) => finding.name === 'dangling-end'));
  assert.equal(reviewed.reply, 'I checked the logs and');
});

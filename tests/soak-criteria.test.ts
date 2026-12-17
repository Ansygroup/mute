import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { capabilityOutcome, quotaRefusals, turnOutcome } from '../scripts/soak.mjs';

const cooling =
  "I couldn't finish this. The model request failed: compatible / openai-fast: 503: " +
  '{"message":"Every provider that can answer is busy right now. Try again in about 5 minutes.",' +
  '"type":"service_unavailable","code":"cooling"} (HTTP 503) [request phase: response]';

test('a provider refusal is not tested, not a pass and not the product breaking', () => {
  const row = capabilityOutcome({ answer: cooling, ms: 31_507, intervalMs: 300_000 });
  assert.equal(row.outcome, 'not tested');
  assert.match(row.reason ?? '', /provider refused/i);
  assert.match(row.code ?? '', /cooling/);
  assert.match(row.answer ?? '', /couldn't finish this/);
});

test('a model failure that is not a refusal is a fail with its text', () => {
  const row = capabilityOutcome({
    answer: "I couldn't finish this. The model request failed: bad request",
    ms: 1_000,
    intervalMs: 300_000,
  });
  assert.equal(row.outcome, 'fail');
  assert.match(row.answer ?? '', /couldn't finish this/);
});

test('an answer that is not a failure is a pass', () => {
  const row = capabilityOutcome({
    answer: 'The PDF contains one line: soak pdf ok.',
    ms: 4_000,
    intervalMs: 300_000,
  });
  assert.equal(row.outcome, 'pass');
  assert.equal(row.slow, undefined);
});

test('a row slower than the leg interval is marked slow with its number', () => {
  const row = capabilityOutcome({ answer: 'done', ms: 400_000, intervalMs: 300_000 });
  assert.equal(row.outcome, 'pass');
  assert.equal(row.slow, true);
  assert.equal(row.ms, 400_000);
});

test('a row that was asked to show its result and did not is a fail', () => {
  const row = capabilityOutcome({
    answer: 'I wrote the file.',
    ms: 2_000,
    intervalMs: 300_000,
    expect: /soak-edit\.txt/,
  });
  assert.equal(row.outcome, 'fail');
  assert.match(row.reason ?? '', /did not show/i);
});

test('a row that shows its result passes the same check', () => {
  const row = capabilityOutcome({
    answer: 'Wrote it to /data/workspace/soak-edit.txt',
    ms: 2_000,
    intervalMs: 300_000,
    expect: /soak-edit\.txt/,
  });
  assert.equal(row.outcome, 'pass');
});

test('a thrown error is a fail that carries the error', () => {
  const row = capabilityOutcome({ error: new Error('POST /api/uploads -> 413'), ms: 10 });
  assert.equal(row.outcome, 'fail');
  assert.match(row.error ?? '', /413/);
});

test('the capability loops use the criterion instead of writing a pass themselves', () => {
  const source = readFileSync(new URL('../scripts/soak.mjs', import.meta.url), 'utf8');
  const writes = source.match(/outcome: 'pass'/g) ?? [];
  // One in the criterion itself; none anywhere else, because that is how three refusals read as
  // Three passes in the first leg.
  assert.equal(writes.length, 1, `outcome: 'pass' is written ${writes.length} times`);
  assert.equal(
    (source.match(/\.\.\.capabilityOutcome\(\{/g) ?? []).length,
    2,
    'both loops spread its verdict into the row',
  );
});

test('a turn whose reply is a refusal notice is not a successful turn', () => {
  // The leg's own log: the server recorded a 503 for this turn, but the window check found no
  // Refusal in range, the previous answer was undefined because it was the first turn, and the
  // Notice was written down as ok: true with 390 characters.
  assert.equal(turnOutcome(cooling, undefined, 0), 'quota');
});

test('a turn whose reply is a model failure that is not a refusal is a failed turn', () => {
  assert.equal(
    turnOutcome("I couldn't finish this. The model request failed: bad request", undefined, 0),
    'failed',
  );
});

test('a turn with a real answer is still ok, and a repeat is still a repeat', () => {
  assert.equal(turnOutcome('4.', undefined, 0), 'ok');
  assert.equal(turnOutcome('4.', '4.', 0), 'repeat');
  assert.equal(turnOutcome('4.', '5.', 0), 'ok');
});

test('the log detector cannot see the current log format, so the reply decides the quota count', () => {
  // The leg that ran 69 turns and answered none reported `quota: 0` and `verdict: product`, because
  // The matcher looks for `[call] ... status=429|402` and the server log writes neither: it writes
  // `[free-tier] no provider can serve; ... cooling 296s more` and a turn_failed event. Every one of
  // Those 69 replies said the provider refused, so the count has to come from the reply.
  const log =
    '[free-tier] call pollinations openai-fast 400 1072ms reason=server\n[free-tier] no provider can serve; tried: pollinations; cooling 296s more\n';
  assert.equal(quotaRefusals(log).length, 0, 'the log matcher finds nothing in the real format');
  assert.equal(turnOutcome(cooling, undefined, 0), 'quota', 'the reply does');
});

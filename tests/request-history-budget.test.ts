import assert from 'node:assert/strict';
import test from 'node:test';
import { fitRequest, instrumentFetch, requestTargetShare } from '../src/server/request-log.ts';

const limit = 16_000;
const target = Math.floor(limit * requestTargetShare);
const tools = [
  {
    type: 'function',
    function: { name: 'send_message', description: 'x'.repeat(800), parameters: {} },
  },
];
const system = { role: 'system', content: 's'.repeat(1_200) };
const newest = { role: 'user', content: 'u'.repeat(200) };
const history = (pairs: number, size: number) =>
  Array.from({ length: pairs }, (_, index) => [
    { role: 'assistant', content: `a${index} ${'a'.repeat(size)}` },
    { role: 'user', content: `q${index} ${'q'.repeat(size)}` },
  ]).flat();
const body = (messages: unknown[]) => JSON.stringify({ model: 'm', messages, tools });

for (const [name, pairs] of [
  ['short', 1],
  ['medium', 6],
  ['long', 40],
] as const) {
  test(`a ${name} history is fitted under the target and still sent`, (t) => {
    const raw = body([system, ...history(pairs, 400), newest]);
    const fitted = fitRequest(raw, limit);
    t.diagnostic(
      `${name}: before=${raw.length} after=${fitted.after} providerCharacters=${fitted.providerCharacters} target=${fitted.target} fixed=${fitted.fixedCharacters} historyBudget=${fitted.historyBudget} dropped=${fitted.dropped}`,
    );
    assert.equal(fitted.refused, false, 'the turn is sent');
    assert.equal(fitted.fits, true, 'the fitted body fits the ceiling');
    assert.ok(
      fitted.after <= target,
      `the body as sent, ${fitted.after}, is inside the target ${target}`,
    );
    assert.equal(fitted.target, target, 'the target is 92% of the ceiling');
    assert.equal(
      fitted.fixedCharacters,
      JSON.stringify({ model: 'm', messages: [system, newest], tools }).length,
      'the fixed part is the body as sent with only the system message and the newest message',
    );
    assert.equal(fitted.historyBudget, target - (fitted.fixedCharacters ?? 0));
  });
}

test('a fixed part that leaves no room for history refuses the turn with the numbers', (t) => {
  const huge = { role: 'system', content: 's'.repeat(15_000) };
  const raw = body([huge, ...history(2, 400), newest]);
  const fitted = fitRequest(raw, limit);
  t.diagnostic(
    `over: providerCharacters=${fitted.providerCharacters} fixed=${fitted.fixedCharacters} historyBudget=${fitted.historyBudget} target=${fitted.target} refused=${fitted.refused}`,
  );
  assert.equal(fitted.refused, true, 'nothing is sent');
  assert.equal(fitted.body, raw, 'the body is returned untouched');
  assert.equal(fitted.fits, false);
  assert.ok((fitted.historyBudget ?? 0) <= 0, 'the budget says there is no room for history');
  assert.equal(fitted.target, target);
});

test('a fixed part over the target but inside the ceiling is sent, not refused', (t) => {
  // The share is headroom for what a turn adds after the body is built; it is not the size
  // That refuses a body. Measured on a real turn: a fixed part of 15,905 characters was
  // Refused at the 14,720 share while the provider accepts 16,000.
  const big = { role: 'system', content: 's'.repeat(14_000) };
  const raw = body([big, newest]);
  const fitted = fitRequest(raw, limit);
  t.diagnostic(
    `fixed=${fitted.fixedCharacters} providerCharacters=${fitted.providerCharacters} target=${target} refused=${fitted.refused} fits=${fitted.fits}`,
  );
  assert.ok((fitted.fixedCharacters ?? 0) > target, 'the fixed part is over the share');
  assert.ok((fitted.fixedCharacters ?? 0) <= limit, 'and inside the provider ceiling');
  assert.equal(fitted.refused, false, 'the provider would take it, so it is sent');
  assert.equal(fitted.fits, true);
  assert.equal(fitted.body, raw, 'nothing was dropped to make it fit');
});

test('a turn with no room for history is refused with the fixed part and the target', async () => {
  const original = globalThis.fetch;
  let sent = 0;
  globalThis.fetch = (async () => {
    sent += 1;
    return new Response('ok');
  }) as typeof globalThis.fetch;
  const huge = { role: 'system', content: 's'.repeat(15_000) };
  const raw = body([huge, ...history(2, 400), newest]);
  const restore = instrumentFetch(false, () => {});
  try {
    const response = await globalThis.fetch('https://example.test/v1/chat/completions', {
      method: 'POST',
      body: raw,
    });
    const payload = (await response.json()) as { error: { message: string; code: string } };
    assert.equal(response.status, 413);
    assert.equal(payload.error.code, 'turn_too_large');
    assert.equal(
      payload.error.message,
      'This message is too long for the current model. Shorten it, or start a new conversation.',
      'the owner reads what to do, not our internals',
    );
    assert.equal(sent, 0, 'nothing reaches the provider');
  } finally {
    restore();
    globalThis.fetch = original;
  }
});

test('the history window keeps the request under the fitted size, not the provider ceiling', async () => {
  const { capHistory, historyWindowChars } = await import('../src/shared/history-cap.ts');
  assert.equal(historyWindowChars, 5_100);
  const rows = Array.from({ length: 40 }, (_, index) => ({ text: 'x'.repeat(400), index }));
  const capped = capHistory(rows);
  const used = capped.rows.reduce((sum, row) => sum + JSON.stringify(row).length, 0);
  assert.ok(used <= 5_100, `history used ${used}`);
  assert.ok(capped.omitted > 0, 'older rows are dropped');
  assert.equal(capped.rows.at(-1)?.index, 39, 'the newest row always stays');
});

test('a one-token cache-warm request is not trimmed or refused for size', async () => {
  const original = globalThis.fetch;
  let seen = '';
  globalThis.fetch = (async (_input: unknown, init?: { body?: unknown }) => {
    seen = String(init?.body ?? '');
    return new Response('ok');
  }) as typeof globalThis.fetch;
  const huge = { role: 'system', content: 's'.repeat(20_000) };
  const warm = JSON.stringify({
    model: 'm',
    max_completion_tokens: 1,
    messages: [huge, newest],
    tools,
  });
  const restore = instrumentFetch(false, () => {});
  try {
    const response = await globalThis.fetch('https://example.test/v1/chat/completions', {
      method: 'POST',
      body: warm,
    });
    assert.equal(response.status, 200, 'the warm request is not refused');
    assert.equal(seen, warm, 'and it is sent untouched');
  } finally {
    restore();
    globalThis.fetch = original;
  }
});

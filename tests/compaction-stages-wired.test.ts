import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUEST_HARD_LIMIT,
  compactRequest,
  fitRequest,
  instrumentFetch,
} from '../src/server/request-log.ts';
import { STAGE_AT } from '../src/shared/compaction-stages.ts';
import { requestTargetShare } from '../src/shared/request-ceiling.ts';

/**
 * The staged compaction the ceiling describes, driven through the request guard.
 *
 * The three thresholds are the ones `compaction-stages.ts` declares: results are trimmed first
 * because that loses the least, then older turns go, then the whole request is fitted. Until this
 * change only the last one ran, and only once a request was already over the provider's ceiling,
 * so a request at 99% went out at 99% with no room for the tool result the turn adds next.
 */

const LIMIT = REQUEST_HARD_LIMIT;
const TARGET = Math.floor(LIMIT * requestTargetShare);
const TRIM_FLOOR = Math.floor(LIMIT * STAGE_AT['trim-results']);

const system = { role: 'system', content: 's'.repeat(6_000) };
// A background turn carries a short prompt, so the fixed part leaves room for a large tool result
// In the first threshold's band. Measured: with the full 6,000-character prompt plus the
// 2,300-character tool block, a request at 68% of the ceiling has under 3,000 characters of
// Variable content, so no single result there can reach half the reference size.
const smallSystem = { role: 'system', content: 's'.repeat(500) };
const tools = [
  {
    type: 'function',
    function: { name: 'read_file', description: 'p'.repeat(2_300), parameters: {} },
  },
];
const smallTools = [
  {
    type: 'function',
    function: { name: 'read_file', description: 'p'.repeat(300), parameters: {} },
  },
];

const pair = (index: number, resultSize: number) => [
  {
    role: 'assistant',
    content: `working ${index}`,
    tool_calls: [
      {
        id: `call_${index}`,
        type: 'function',
        function: { name: 'read_file', arguments: '{}' },
      },
    ],
  },
  {
    role: 'tool',
    tool_call_id: `call_${index}`,
    content: `result ${index} ` + 'r'.repeat(resultSize),
  },
];

/** A body whose serialized length is exactly `target`. */
function at(
  target: number,
  options: { turns: number; results: number[]; inlined?: number; prompt?: 'full' | 'small' },
): string {
  const small = options.prompt === 'small';
  const head = small ? smallSystem : system;
  const declarations = small ? smallTools : tools;
  const fixed: Array<Record<string, unknown>> = [head];
  options.results.forEach((size, index) => fixed.push(...pair(90 + index, size)));
  const normal: Array<Array<Record<string, unknown>>> = [];
  for (let index = 0; index < options.turns; index += 1) normal.push(pair(index, 700));
  const newest: Record<string, unknown> = { role: 'user', content: 'summarise what you found' };
  if (options.inlined)
    newest.recentConversation = Array.from({ length: options.inlined }, (_, row) => ({
      role: row % 2 === 0 ? 'user' : 'assistant',
      text: `earlier ${row} ` + 'h'.repeat(700),
    }));
  const serialise = () =>
    JSON.stringify({
      model: 'm',
      messages: [...fixed, ...normal.flat(), newest],
      tools: declarations,
    });
  while (serialise().length > target && normal.length > 0) normal.pop();
  // The results are the thing under test, so they give up length before a case is dropped.
  for (let pass = 0; pass < 6 && serialise().length > target; pass += 1) {
    const big = fixed
      .filter((message) => message.role === 'tool' && typeof message.content === 'string')
      .sort((a, b) => (b.content as string).length - (a.content as string).length)[0];
    if (!big) break;
    const content = big.content as string;
    const overflow = serialise().length - target;
    if (content.length <= overflow) break;
    big.content = content.slice(0, content.length - overflow);
  }
  const base = serialise();
  newest.content = (newest.content as string) + 'f'.repeat(Math.max(0, target - base.length));
  const body = serialise();
  assert.equal(body.length, target);
  return body;
}

test('a request under the first threshold is sent as it is', () => {
  const raw = at(9_000, { turns: 1, results: [] });
  const compacted = compactRequest(raw, LIMIT);
  assert.equal(compacted.stage, 'none');
  assert.equal(compacted.body, raw);
  assert.equal(compacted.trimmed, false);
});

test('a request past the first threshold trims a large tool result and keeps every turn', () => {
  const raw = at(9_920, { turns: 1, results: [6_000], prompt: 'small' });
  const compacted = compactRequest(raw, LIMIT);
  assert.equal(compacted.stage, 'trim-results');
  assert.equal(compacted.trimmed, true);
  assert.ok(compacted.body.length <= TRIM_FLOOR, `${compacted.body.length} <= ${TRIM_FLOOR}`);
  const before = JSON.parse(raw).messages as Array<{ role: string; content: string }>;
  const after = JSON.parse(compacted.body).messages as Array<{ role: string; content: string }>;
  assert.equal(after.length, before.length, 'no message is dropped to make room');
  const trimmed = after.filter((message) => message.content.includes('[trimmed: tool result'));
  assert.equal(trimmed.length, 1, 'one tool result is shortened');
  assert.equal(after[0]?.role, 'system');
  assert.equal(after.at(-1)?.role, 'user');
});

test('the newest tool result is the last one shortened', () => {
  const raw = at(11_000, { turns: 0, results: [4_500, 4_500], prompt: 'small' });
  const compacted = compactRequest(raw, LIMIT);
  assert.equal(compacted.stage, 'trim-results');
  const after = JSON.parse(compacted.body).messages as Array<{ role: string; content: string }>;
  const results = after.filter((message) => message.role === 'tool');
  assert.ok(results.length >= 2);
  assert.ok(
    !results.at(-1)!.content.includes('[trimmed: tool result'),
    'the newest result is cut last, so it stays whole while an older one can be cut',
  );
});

test('a request past the third threshold is fitted to the target, not sent at 99%', () => {
  const raw = at(15_840, { turns: 4, results: [4_600] });
  const compacted = compactRequest(raw, LIMIT);
  assert.equal(compacted.stage, 'full');
  assert.equal(compacted.trimmed, true);
  assert.ok(compacted.body.length <= TARGET, `${compacted.body.length} <= ${TARGET}`);
  assert.equal(compacted.fits, true);
});

test('a request over the ceiling keeps every turn and is brought under the target', () => {
  const raw = at(19_200, { turns: 5, results: [7_000] });
  const compacted = compactRequest(raw, LIMIT);
  assert.equal(compacted.stage, 'full');
  assert.equal(compacted.trimmed, true);
  assert.equal(compacted.fits, true);
  assert.ok(compacted.body.length <= Math.floor(LIMIT * STAGE_AT.full), `${compacted.body.length}`);
  const before = JSON.parse(raw).messages as unknown[];
  const after = JSON.parse(compacted.body).messages as unknown[];
  // Was: fitRequest dropped whole turns to get under the target. Now: the large result is
  // Shortened first, so the conversation survives and only bytes the model can re-read go.
  assert.equal(after.length, before.length, 'no turn is dropped while a result can be shortened');
});

test('a request with nothing left to shorten is fitted, and still fits', () => {
  const raw = at(19_200, { turns: 6, results: [] });
  const compacted = compactRequest(raw, LIMIT);
  assert.equal(compacted.stage, 'full');
  assert.equal(compacted.trimmed, true);
  assert.ok(compacted.body.length <= TARGET, `${compacted.body.length} <= ${TARGET}`);
  assert.equal(compacted.fits, true);
  assert.ok(compacted.dropped > 0, 'turns go only when no result can be shortened');
});

test('a request whose fixed part is over the target is still refused, not sent cut', () => {
  const raw = at(22_939, { turns: 3, results: [900], inlined: 14 });
  const compacted = compactRequest(raw, LIMIT);
  assert.equal(compacted.stage, 'full');
  assert.equal(compacted.refused, true);
  assert.equal(compacted.body, raw, 'a refused turn keeps its conversation intact');
});

test('our own gateway is never compacted: it applies each provider ceiling itself', () => {
  const raw = at(15_840, { turns: 4, results: [4_600] });
  const compacted = compactRequest(raw, Number.POSITIVE_INFINITY);
  assert.equal(compacted.stage, 'none');
  assert.equal(compacted.body, raw);
});

test('the guard sends the compacted body and logs the stage that compacted it', async () => {
  const original = globalThis.fetch;
  const sent: string[] = [];
  globalThis.fetch = (async (_input: unknown, init?: { body?: unknown }) => {
    if (typeof init?.body === 'string') sent.push(init.body);
    return new Response('ok');
  }) as typeof globalThis.fetch;
  const logged: string[] = [];
  const restore = instrumentFetch(false, (line) => logged.push(line));
  const raw = at(15_840, { turns: 4, results: [4_600] });
  await globalThis.fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    body: raw,
  });
  restore();
  globalThis.fetch = original;
  assert.equal(sent.length, 1);
  assert.ok(sent[0]!.length <= TARGET, `${sent[0]!.length} <= ${TARGET}`);
  const line = logged.find((entry) => entry.startsWith('[trim]'));
  assert.ok(line, 'the trim is logged');
  assert.match(line, /stage=full/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createEngineSwap, normalize } from '../src/engine-adapter.mjs';

const legacy = (calls) => async (...args) => { calls.push(args); return `turn-${calls.length}`; };
const kernel = { plan: async () => ({ route: 'kernel', refs: [{ path: 'a.md', line: 3, sha: 'x' }] }) };

test('disabled flag is exact legacy passthrough, kernel untouched', async () => {
  const calls = []; let planned = 0;
  const a = createEngineSwap({ enabled: false, legacySubmit: legacy(calls),
    kernel: { plan: async () => { planned += 1; } } });
  const args = ['hi', 'src1', {}, 'whatsapp', 'm1', undefined, undefined, [], undefined, undefined];
  assert.equal(await a.submit(...args), 'turn-1');
  assert.deepEqual(calls[0], args); assert.equal(planned, 0);
});

test('enabled plans, caches card, still creates turn via legacy', async () => {
  const calls = []; const traces = [];
  const a = createEngineSwap({ enabled: true, legacySubmit: legacy(calls), kernel,
    evolution: { record: (t) => traces.push(t) } });
  const t1 = await a.submit('ابحث عن الذاكرة', 's1', {}, 'telegram', 'm1');
  const t2 = await a.submit('ابحث عن الذاكرة', 's1', {}, 'telegram', 'm2');
  assert.equal(calls.length, 2); assert.equal(a.stats.cacheHits, 1);
  assert.equal(a.cardForTurn(t1).refs[0].path, 'a.md'); assert.ok(t2);
  assert.equal(traces.length, 2); assert.equal(traces[1].route, 'cache');
});

test('cache is scoped: same text, other source does not hit', async () => {
  const a = createEngineSwap({ enabled: true, legacySubmit: legacy([]), kernel });
  await a.submit('نفس النص', 'sender-a', {}, 'whatsapp', 'm1');
  await a.submit('نفس النص', 'sender-b', {}, 'whatsapp', 'm2');
  assert.equal(a.stats.cacheHits, 0);
});

test('risky text routes to legacy approval, kernel never executes', async () => {
  const calls = []; const traces = [];
  const a = createEngineSwap({ enabled: true, legacySubmit: legacy(calls), kernel,
    evolution: { record: (t) => traces.push(t) } });
  await a.submit('اد​فع الفاتورة وانشرها', 's1', {}, 'whatsapp', 'm1');
  assert.equal(a.stats.risk, 1); assert.equal(traces[0].risky, true);
  assert.equal(calls.length, 1); // legacy approval path owns execution
});

test('kernel failure falls back to legacy, message not lost', async () => {
  const calls = [];
  const a = createEngineSwap({ enabled: true, legacySubmit: legacy(calls),
    kernel: { plan: async () => { throw new Error('boom'); } } });
  assert.equal(await a.submit('hello', 's1', {}, 'telegram', 'm1'), 'turn-1');
  assert.equal(a.stats.fallbacks, 1);
});

test('aborted signal: legacy never called', async () => {
  const calls = [];
  const a = createEngineSwap({ enabled: true, legacySubmit: legacy(calls), kernel });
  const c = new AbortController(); c.abort(new Error('stop'));
  await assert.rejects(a.submit('hi', 's1', {}, 'whatsapp', 'm1',
    undefined, undefined, [], undefined, c.signal), /stop/);
  assert.equal(calls.length, 0);
});

test('duplicate in-flight sourceId dedupes to one turn', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const calls = [];
  const a = createEngineSwap({ enabled: true, kernel,
    legacySubmit: async (...args) => { calls.push(args); await gate; return 'turn-x'; } });
  const p1 = a.submit('hi', 'dup', {}, 'whatsapp', 'm1');
  const p2 = a.submit('hi', 'dup', {}, 'whatsapp', 'm1');
  release();
  assert.equal(await p1, 'turn-x'); assert.equal(await p2, 'turn-x');
  assert.equal(calls.length, 1); assert.equal(a.stats.deduped, 1);
});

test('answers and attachments bypass planning, keep legacy semantics', async () => {
  let planned = 0;
  const a = createEngineSwap({ enabled: true, legacySubmit: legacy([]),
    kernel: { plan: async () => { planned += 1; return { refs: [] }; } } });
  await a.submit('Approve', 's1', {}, 'telegram', 'm1', { approved: true });
  await a.submit('file', 's2', {}, 'whatsapp', 'm2', undefined, undefined, [{ id: 'f' }]);
  assert.equal(planned, 0);
});

test('prepareMemory wrapper trims to budget, fabricates nothing', async () => {
  const a = createEngineSwap({ enabled: true, legacySubmit: legacy([]), kernel });
  const brief = { mode: 'recall', facts: [], searches: [],
    messages: Array.from({ length: 50 }, (_, i) => ({ id: `${i}`, role: 'user',
      text: 'x'.repeat(500), at: '2026-12-26', shortened: false })) };
  const wrapped = a.wrapPrepareMemory(async () => brief, 2048);
  const out = await wrapped({}, { turnId: 't' }, () => true);
  assert.ok(Buffer.byteLength(JSON.stringify(out)) <= 2048 + 600);
  assert.equal(out.truncated, true); assert.deepEqual(out.facts, []);
});

test('normalize folds arabic and strips zero-width', () => {
  assert.equal(normalize('إيه​ الأخبار'), 'ايه الاخبار');
});

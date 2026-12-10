import assert from 'node:assert/strict';
import test from 'node:test';
import { startNod } from './e2e-harness.ts';

type Tally = { ok: number; card_failed: number; card_failed_recovered: number };
type Slice = { turns: number };
type CardStats = {
  cards: { byType: Record<string, Tally>; totals: Tally };
  ttft: { boundary: string; before: Slice; after: Slice; last20: Slice };
};

test(
  'the card-stats route reports the counter and both sides of the card boundary',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 240_000 },
  async (t) => {
    const nod = await startNod();
    t.after(() => nod.close());

    const refused = await fetch(`${nod.url}/api/card-stats`, { headers: { origin: nod.url } });
    assert.equal(refused.status, 401, 'the route refuses a request without the owner key');
    const refusal = await refused.text();
    assert.ok(!refusal.includes('byType'), 'the refusal carries no counts');

    const sent = await nod.send('hello there');
    assert.ok(sent.turnId, 'the message came back with a turn id');
    await nod.settle();

    const stats = await nod.api<CardStats>('GET', '/api/card-stats');
    assert.equal(typeof stats.cards.byType, 'object', 'the payload carries a per-type counter');
    assert.deepEqual(Object.keys(stats.cards.totals).sort(), [
      'card_failed',
      'card_failed_recovered',
      'ok',
    ]);
    for (const [name, tally] of Object.entries(stats.cards.byType))
      for (const field of ['ok', 'card_failed', 'card_failed_recovered'] as const)
        assert.equal(typeof tally[field], 'number', `${name}.${field} is a count`);
    assert.equal(stats.ttft.boundary, '2026-12-09T23:21:15Z', 'the boundary is the card commit');
    const summed = Object.values(stats.cards.byType).reduce(
      (sum, tally) => ({
        ok: sum.ok + tally.ok,
        card_failed: sum.card_failed + tally.card_failed,
        card_failed_recovered: sum.card_failed_recovered + tally.card_failed_recovered,
      }),
      { ok: 0, card_failed: 0, card_failed_recovered: 0 },
    );
    assert.deepEqual(stats.cards.totals, summed, 'the totals are the sum of the per-type counts');
    for (const name of ['before', 'after', 'last20'] as const)
      assert.equal(typeof stats.ttft[name].turns, 'number', `ttft.${name} counts turns`);
    assert.ok(stats.ttft.after.turns >= 1, 'a reply delivered now lands after the boundary');
    assert.ok(stats.ttft.last20.turns >= 1, 'the last-20 slice holds the reply just delivered');
    assert.ok(stats.ttft.last20.turns <= 20, 'the recent slice stops at twenty turns');

    const late = await nod.api<CardStats>('GET', '/api/card-stats?boundary=2099-01-01T00:00:00Z');
    assert.ok(
      late.ttft.before.turns > stats.ttft.before.turns,
      'a later boundary moves the reply into before',
    );
    assert.equal(late.ttft.after.turns, 0, 'no reply is after a boundary in the future');
  },
);

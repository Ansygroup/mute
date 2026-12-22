import assert from 'node:assert/strict';
import test from 'node:test';
import { startNod } from './e2e-harness.ts';

type MarkRow = {
  status: string;
  received_at: Date | null;
  started_at: Date | null;
  provider_sent_at: Date | null;
  provider_first_byte_at: Date | null;
  first_token_at: Date | null;
  first_send_at: Date | null;
  complete_at: Date | null;
};

type Timings = {
  since: string;
  turns: number;
  queue: { n: number; p50: number | null; p95: number | null; max: number | null };
  providerSent: { n: number; p50: number | null; p95: number | null; max: number | null };
  providerWait: { n: number; p50: number | null; p95: number | null; max: number | null };
  prefill: { n: number; p50: number | null; p95: number | null; max: number | null };
  firstToken: { n: number; p50: number | null; p95: number | null; max: number | null };
  firstSend: { n: number; p50: number | null; p95: number | null; max: number | null };
  firstOutput: { n: number; p50: number | null; p95: number | null; max: number | null };
  complete: { n: number; p50: number | null; p95: number | null; max: number | null };
  rows: Array<{
    id: string;
    status: string;
    received_at: string | null;
    provider_sent_at: string | null;
    provider_first_byte_at: string | null;
    first_token_at: string | null;
    first_send_at: string | null;
    complete_at: string | null;
  }>;
};

test(
  'one delivered turn fills the four marks and the timings route reads them back',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 240_000 },
  async (t) => {
    const nod = await startNod();
    t.after(() => nod.close());
    const since = new Date(Date.now() - 60_000).toISOString();

    const ackStarted = performance.now();
    const sent = await nod.send('hello there');
    const ackMs = Math.round(performance.now() - ackStarted);
    assert.ok(sent.turnId, 'the message came back with a turn id');
    assert.ok(ackMs < 5_000, `the send was acknowledged in ${ackMs} ms`);

    await nod.settle();

    const [turn] = await nod.query<MarkRow>(
      `SELECT status,received_at,started_at,provider_sent_at,provider_first_byte_at,
              first_token_at,first_send_at,complete_at
         FROM turns WHERE id=$1`,
      [sent.turnId],
    );
    assert.ok(turn, 'the turn row exists');
    assert.notEqual(turn.status, 'queued');
    assert.notEqual(turn.status, 'running');
    for (const mark of ['received_at', 'first_token_at', 'first_send_at', 'complete_at'] as const)
      assert.ok(turn[mark] instanceof Date, `${mark} is filled on a delivered turn`);
    // The stub provider answers inside this process, so a delivered turn here carries no provider
    // Mark: one written for an in-process answer would be a measurement of nothing.
    assert.equal(turn.provider_sent_at, null, 'no provider request left, so no send is marked');
    assert.equal(turn.provider_first_byte_at, null, 'and no provider answered, so no byte');

    const at = (mark: keyof MarkRow) => (turn[mark] as Date).getTime();
    assert.ok(at('received_at') <= at('started_at'), 'received_at comes before the work started');
    assert.ok(at('received_at') <= at('first_token_at'), 'the first token comes after arrival');
    assert.ok(at('first_token_at') <= at('first_send_at'), 'the first token comes before the send');
    assert.ok(at('first_send_at') <= at('complete_at'), 'the turn completes after its first send');

    const [reply] = await nod.query<{ delivered_at: Date | null; role: string }>(
      `SELECT role,delivered_at FROM messages WHERE turn_id=$1 AND role='assistant'`,
      [sent.turnId],
    );
    assert.ok(reply, 'the assistant message exists');
    assert.ok(reply.delivered_at instanceof Date, 'a web reply records when it was delivered');

    const timings = await nod.api<Timings>('GET', `/api/timings?since=${since}`);
    assert.ok(timings.turns >= 1, 'the route counts the turn');
    for (const name of ['queue', 'firstToken', 'firstSend', 'complete'] as const) {
      assert.ok(timings[name].n >= 1, `${name} has a measurement`);
      assert.equal(typeof timings[name].p50, 'number', `${name} reports a p50`);
      assert.ok((timings[name].p50 as number) >= 0, `${name} p50 is not negative`);
    }
    // The route reports the provider series even on a turn that carries no provider mark, so a
    // Reader is not left guessing whether the number is missing or zero.
    for (const name of ['providerSent', 'providerWait', 'prefill'] as const)
      assert.equal(typeof timings[name].n, 'number', `${name} is reported`);
    const mine = timings.rows.find((row) => row.id === sent.turnId);
    assert.ok(mine, 'the route returns this turn');
    assert.ok(mine.received_at && mine.first_token_at && mine.first_send_at && mine.complete_at);

    const again = await nod.api<Timings>('GET', `/api/timings?since=${since}`);
    const same = again.rows.find((row) => row.id === sent.turnId);
    assert.equal(same?.first_token_at, mine.first_token_at, 'a later read does not move the mark');
  },
);

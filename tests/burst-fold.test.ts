import assert from 'node:assert/strict';
import test from 'node:test';
import { startNod } from './e2e-harness.ts';

test(
  'two messages 200ms apart are one turn and one answer',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 240_000 },
  async (t) => {
    const nod = await startNod();
    t.after(() => nod.close());

    await nod.send('hold: the venue is booked');
    await nod.running('hold: the venue is booked');
    await new Promise((done) => setTimeout(done, 200));
    await nod.send('and the deposit is paid');
    await nod.release('hold: the venue is booked');
    await nod.settle();

    // A folded message keeps its row but never starts, so a turn that started is a turn that ran.
    const turns = await nod.query<{ id: string; messages: number }>(
      `SELECT u.id,(SELECT count(*)::int FROM messages m WHERE m.turn_id=u.id AND m.role='user') AS messages
         FROM turns u WHERE u.source='user' AND u.started_at IS NOT NULL
        ORDER BY u.started_at`,
    );
    assert.equal(turns.length, 1, 'one turn started, not two');
    assert.equal(turns[0]!.messages, 2, 'both messages are on that turn');

    const replies = await nod.query<{ text: string }>(
      "SELECT text FROM messages WHERE role='assistant' AND turn_id=$1 ORDER BY created_at,id",
      [turns[0]!.id],
    );
    assert.ok(replies.length > 0, 'the turn answered');
    assert.ok(
      replies.some((message) => message.text.includes('the deposit is paid')),
      'the second message was answered in the same turn',
    );
  },
);

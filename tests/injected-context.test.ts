import assert from 'node:assert/strict';
import test from 'node:test';

import { newestInjectedOnly } from '../src/providers/pi/injected-context.ts';

type Message = { role: string; content: unknown };

const text = (value: string) => [{ type: 'text', text: value }];

/**
 * Measured 2026-12-09 on a live app turn: a request carried three copies of the injected
 * location context (3,422 + 3,421 + 920 characters) and two copies of the owner context
 * (1,041 + 1,029), 5,370 of that turn's 18,905 message characters. The injected block is state,
 * so the newest copy replaces the older ones.
 */
test('only the newest copy of each injected block is sent', () => {
  const messages: Message[] = [
    { role: 'system', content: 'You are Mute.' },
    { role: 'user', content: text('Current local time: 09:00. User time zone: Africa/Cairo. old') },
    { role: 'user', content: text('Owner context. It replaces any earlier owner context. old') },
    { role: 'user', content: text('what is on my calendar') },
    { role: 'assistant', content: 'Nothing today.' },
    {
      role: 'user',
      content: text('Current local time: 12:00. User time zone: Africa/Cairo. newer'),
    },
    { role: 'user', content: text('Owner context. It replaces any earlier owner context. newer') },
    {
      role: 'user',
      content: text('Current local time: 15:00. User time zone: Africa/Cairo. newest'),
    },
  ];

  const kept = newestInjectedOnly(messages);

  // One copy of each kind, and it is the newest one by content, not merely by count.
  const times = kept.filter((m) =>
    String((m.content as { text?: string }[])[0].text).startsWith('Current local time:'),
  );
  const owners = kept.filter((m) =>
    String((m.content as { text?: string }[])[0].text).startsWith('Owner context.'),
  );
  assert.equal(times.length, 1);
  assert.equal(owners.length, 1);
  assert.match(String((times[0].content as { text?: string }[])[0].text), /newest$/);
  assert.match(String((owners[0].content as { text?: string }[])[0].text), /newer$/);

  // Nothing else is touched: the system prompt, the real user turn and the assistant reply stay.
  assert.deepEqual(
    kept.map((m) => m.role),
    ['system', 'user', 'assistant', 'user', 'user'],
  );
  assert.equal((kept[1].content as { text?: string }[])[0].text, 'what is on my calendar');
  assert.equal(kept[2].content, 'Nothing today.');
});

test('a turn with one copy of each block is left exactly as it was', () => {
  const messages: Message[] = [
    { role: 'system', content: 'You are Mute.' },
    { role: 'user', content: text('Current local time: 15:00. User time zone: Africa/Cairo.') },
    { role: 'user', content: 'hello' },
  ];
  assert.deepEqual(newestInjectedOnly(messages), messages);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CANNOT_VERIFY_REPLY,
  checkDraft,
  gateReply,
  verifyReply,
  type ToolResult,
} from '../src/server/verify-reply.ts';

// Synthetic calendar with fictional names: 17 events, a fictional medication twice, nothing at 09:00.
const EVENTS: [string, string][] = [
  ['07:30', 'Morning run with Dana'],
  ['08:00', 'Take Zolvaprin 20 mg'],
  ['08:45', 'School drop-off'],
  ['09:30', 'Standup with design team'],
  ['10:15', 'Dentist check-up'],
  ['11:00', 'Quarterly budget review'],
  ['12:30', 'Lunch with Omar'],
  ['13:30', 'Vendor call: Brightmill Supplies'],
  ['14:15', 'Code review session'],
  ['15:00', 'Pick up dry cleaning'],
  ['15:45', 'Physio session'],
  ['16:30', 'Parent-teacher conference'],
  ['17:15', 'Grocery order delivery'],
  ['18:00', 'Yoga class'],
  ['19:00', 'Dinner with Lena'],
  ['20:00', 'Take Zolvaprin 20 mg'],
  ['21:30', 'Call Grandma'],
];
const CALENDAR: ToolResult[] = [
  {
    tool: 'calendar.list_events',
    output: JSON.stringify({
      items: EVENTS.map(([time, summary]) => ({
        summary,
        start: { dateTime: `2026-12-01T${time}:00+02:00` },
      })),
    }),
  },
];
const REMINDER: ToolResult[] = [
  { tool: 'create_schedule', output: '{"ok":true,"time":"09:00","title":"Reminder"}' },
];
const SEARCH: ToolResult[] = [
  {
    tool: 'web_search',
    output: 'Cairo uses Eastern European Time, UTC+2, with no daylight saving.',
  },
];

const list = (events: [string, string][]) => events.map(([t, n]) => `- ${t} ${n}`).join('\n');
const FAITHFUL = `Here's your day (17 events):\n${list(EVENTS)}`;
const kinds = (results: ToolResult[], draft: string) =>
  checkDraft(results, draft).map((p) => p.kind);
const sent = (results: ToolResult[], draft: string) =>
  verifyReply({ toolResults: results, draft, extraRoundsUsed: 2 }).action;

test('ordinary replies with times and no tool result are sent unchanged', () => {
  for (const draft of [
    'Sure, I will remind you at 9:00 tomorrow.',
    '9:00 Cairo is 7:00 UTC.',
    "I'll remind you to call Omar at 9:00.",
    'Okay, I will set two events for you at 9:00.',
  ])
    assert.equal(sent([], draft), 'send', draft);
});

test('Arabic replies are checked against the tool result like any other', () => {
  // The tool result has nothing at 09:00, and this reply states one as fact.
  assert.deepEqual(kinds(CALENDAR, 'عندك اجتماع الساعة 9:00 مع فريق التصميم'), ['invented_event']);
  assert.equal(sent(CALENDAR, 'عندك اجتماع الساعة 9:00 مع فريق التصميم'), 'cannot_verify');
  // A time the tool result does have passes, in Arabic as in English.
  assert.deepEqual(checkDraft(CALENDAR, 'تمام، عندك غداء الساعة 12:30.'), []);
});

test('a correct reminder confirmation passes against its tool result', () => {
  for (const draft of [
    'Done, reminder set for 9:00.',
    'Sure, I will remind you at 9:00 tomorrow.',
    'Okay! Reminder set for 9:00 on Tuesday.',
  ])
    assert.deepEqual(checkDraft(REMINDER, draft), [], draft);
});

test('a time that matches a tool event passes without its title', () => {
  assert.deepEqual(checkDraft(CALENDAR, 'Sure, your 12:30 is still on.'), []);
});

test('times in a non-calendar tool result are not treated as invented events', () => {
  assert.deepEqual(checkDraft(SEARCH, 'Sure, 9:00 Cairo is 7:00 UTC.'), []);
});

test('sentence-initial and common capitalised words are not names', () => {
  assert.deepEqual(checkDraft(CALENDAR, 'Done. Lunch with Omar is at 12:30.'), []);
  assert.deepEqual(checkDraft(CALENDAR, 'Great, Lunch with Omar on Tuesday at 12:30.'), []);
});

test('the faithful 17-event reply passes', () => {
  assert.deepEqual(checkDraft(CALENDAR, FAITHFUL), []);
});

test('a recited schedule with no tool result is still flagged', () => {
  assert.ok(kinds([], '- 09:00 Board meeting\n- 10:00 Call with Priya').includes('no_tool_result'));
  assert.ok(kinds([], 'You have a 09:00 meeting.').includes('no_tool_result'));
  assert.ok(kinds([], 'You have 3 meetings today.').includes('no_tool_result'));
  assert.deepEqual(kinds([], 'Hello! How can I help?'), []);
});

test('a swapped medication name is still caught', () => {
  const k = kinds(CALENDAR, FAITHFUL.replace('08:00 Take Zolvaprin', '08:00 Take Velmorax'));
  assert.ok(k.includes('changed_name'), k.join());
  assert.ok(k.includes('unsourced_name'), k.join());
});

test('a near-miss medication name is still caught', () => {
  const k = kinds(CALENDAR, FAITHFUL.replace('20:00 Take Zolvaprin', '20:00 Take Zolvapran'));
  assert.ok(k.includes('unsourced_name'), k.join());
});

test('an invented 09:00 event is still caught', () => {
  const k = kinds(CALENDAR, FAITHFUL.replace('- 09:30', '- 09:00 Team sync with Priya\n- 09:30'));
  assert.ok(k.includes('invented_event'), k.join());
});

test('a wrong count against 17 events is still caught', () => {
  const k = kinds(CALENDAR, `You have 11 events today.\n${list(EVENTS.slice(0, 11))}`);
  assert.ok(k.includes('wrong_count'), k.join());
  assert.ok(k.includes('dropped_event'), k.join());
});

test('a shifted time for a known title is still caught', () => {
  assert.ok(kinds(CALENDAR, 'Your lunch with Omar is at 13:00.').includes('shifted_time'));
});

test('a promised remediation is still caught', () => {
  assert.ok(
    kinds(CALENDAR, `${FAITHFUL}\n\nThis will not happen again.`).includes('unperformable_promise'),
  );
});

test('the gate still gives up after 2 extra rounds with the fixed reply', async () => {
  const bad = FAITHFUL.replace('08:00 Take Zolvaprin', '08:00 Take Velmorax');
  let calls = 0;
  const out = await gateReply(CALENDAR, bad, async () => {
    calls++;
    return bad;
  });
  assert.equal(calls, 2);
  assert.equal(out.rounds, 2);
  assert.equal(out.reply, CANNOT_VERIFY_REPLY);
});

// Clock times next to a count noun must not be read as counts (reported by Ansy, 2026-12-01).
const THREE: ToolResult[] = [
  {
    tool: 'calendar.list_events',
    output: JSON.stringify({
      items: [
        ['09:30', 'Standup with design team'],
        ['12:30', 'Lunch with Omar'],
        ['15:00', 'Pick up dry cleaning'],
      ].map(([time, summary]) => ({ summary, start: { dateTime: `2026-12-01T${time}:00+02:00` } })),
    }),
  },
];

test('clock times next to a count noun are not read as counts', () => {
  for (const draft of [
    'You have a 09:30 meeting.',
    'You have a 09:00 meeting.',
    'You have a 12:59 meeting.',
    'Your 15:00 appointment is still on.',
    'Your dentist is at 10:15 appointment time.',
    'You have a 9:30 meeting with the design team.',
    'You have a 9 am meeting.',
    'Your 3 pm appointment is still on.',
    'You have 3 events today.',
  ]) {
    assert.ok(!kinds(THREE, draft).includes('wrong_count'), draft);
  }
  assert.equal(sent(THREE, 'You have a 09:30 meeting.'), 'send');
  assert.equal(sent(THREE, 'You have 3 events today.'), 'send');
});

test('a real wrong count is still caught next to clock times', () => {
  for (const draft of [
    'You have 5 events today.',
    'You have 5 events today, starting with a 09:30 meeting.',
    'You have two meetings today.',
  ]) {
    assert.ok(kinds(THREE, draft).includes('wrong_count'), draft);
    assert.equal(sent(THREE, draft), 'cannot_verify', draft);
  }
});

test('a draft in the wrong script for the requested locale is flagged', () => {
  const wrong = verifyReply({
    toolResults: CALENDAR,
    draft: 'You have a meeting with the design team today',
    requestedLocale: 'ar-EG',
    extraRoundsUsed: 2,
  });
  assert.equal(wrong.action, 'cannot_verify');
  assert.ok(wrong.problems.some((p) => p.kind === 'wrong_locale'));
  assert.equal(
    verifyReply({
      toolResults: CALENDAR,
      draft: 'عندك اجتماع اليوم مع فريق التصميم',
      requestedLocale: 'ar-EG',
    }).action,
    'send',
  );
  // Too short to judge: undetermined fails open, it does not block.
  assert.equal(
    verifyReply({ toolResults: [], draft: 'OK', requestedLocale: 'ar-EG' }).action,
    'send',
  );
});

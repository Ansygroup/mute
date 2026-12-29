import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CANNOT_VERIFY_REPLY,
  CANNOT_VERIFY_REPLY_AR,
  checkDraft,
  findTimes,
  normalizeTimeText,
  verifyReply,
  type ToolResult,
} from '../src/server/verify-reply.ts';

// An Arabic reply is the one most of this product's owners will write, so the checks that stop a
// Reply claiming something untrue have to read it. Times are the part that misleads first.

const EVENTS: [string, string][] = [
  ['09:30', 'Standup with design team'],
  ['12:30', 'Lunch with Omar'],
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
const kinds = (draft: string) => checkDraft(CALENDAR, draft).map((p) => p.kind);

test('an Arabic reply that states a time the tool result does not have is caught', () => {
  assert.deepEqual(kinds('عندك اجتماع الساعة 9:00 مع فريق التصميم'), ['invented_event']);
});

test('Arabic-Indic digits name the same times as Latin ones', () => {
  assert.deepEqual(kinds('اجتماعك الساعة ٩:٣٠.'), []);
  assert.deepEqual(kinds('اجتماعك الساعة ٩:٠٠.'), ['invented_event']);
  assert.deepEqual(kinds('مكالمة جدتك الساعة ٢١:٣٠.'), []);
});

test('the Arabic half of the day is read the way the clock is written', () => {
  assert.deepEqual(kinds('مكالمة جدتك الساعة 9:30 مساء.'), []);
  assert.deepEqual(kinds('مكالمة جدتك الساعة 9 مساء.'), ['invented_event']);
  assert.deepEqual(kinds('الستاند أب الساعة ٩:٣٠ صباحاً.'), []);
});

test('one Arabic word inside an English reply does not drop the line from the check', () => {
  assert.deepEqual(kinds('Move the 18:45 مراجعة to later.'), ['invented_event']);
});

test('a line that mixes Arabic and English is checked as one line', () => {
  assert.ok(kinds('الاجتماع Zoom الساعة 18:45.').includes('invented_event'));
});

test('an Arabic list that says it is partial is not reported as dropping events', () => {
  assert.deepEqual(kinds('بعض مواعيدك بكرة:\n- 9:30 ستاند أب\n- 12:30 غداء'), []);
});

test('the refusal is written in the language of the reply it replaces', () => {
  const arabic = verifyReply({
    toolResults: CALENDAR,
    draft: 'عندك اجتماع الساعة 9:00.',
    extraRoundsUsed: 2,
  });
  assert.equal(arabic.action, 'cannot_verify');
  assert.equal(arabic.replacementReply, CANNOT_VERIFY_REPLY_AR);
  assert.match(CANNOT_VERIFY_REPLY_AR, /مش قادر أتأكد/);
  const english = verifyReply({
    toolResults: CALENDAR,
    draft: 'You have a meeting at 9:00.',
    extraRoundsUsed: 2,
  });
  assert.equal(english.replacementReply, CANNOT_VERIFY_REPLY);
  // One Arabic word does not make an English reply Arabic.
  const mixed = verifyReply({
    toolResults: CALENDAR,
    draft: 'Your 9:00 مراجعة is confirmed.',
    extraRoundsUsed: 2,
  });
  assert.equal(mixed.replacementReply, CANNOT_VERIFY_REPLY);
});

test('the clock reader takes both scripts in one sentence', () => {
  assert.deepEqual(findTimes('الساعة ٩:٣٠ مساء و 10:30 pm'), ['21:30', '22:30']);
  assert.equal(normalizeTimeText('الساعة ٩ مساءً'), ' 9 pm');
});

/*
 * The three shapes a native speaker writes and would be annoyed to have refused. Each one was a
 * defect found by running the gate on ordinary Arabic, not by reading its patterns: a pattern
 * translated into Arabic is not a gate that reads Arabic.
 */

test('a distance in metres is not a time of day', () => {
  assert.deepEqual(findTimes('المسافة 5 م من البيت'), []);
  assert.deepEqual(findTimes('المسافة ٥ م من البيت'), []);
  assert.deepEqual(findTimes('صفحة 7 ص'), []);
  assert.deepEqual(kinds('المسافة 5 م من البيت، والمواعيد زي ما هي.'), []);
});

test('a clock still makes the letter a half of the day', () => {
  assert.deepEqual(findTimes('الساعة 9 م'), ['21:00']);
  assert.deepEqual(findTimes('الساعة ٩:٣٠ م'), ['21:30']);
  assert.deepEqual(findTimes('9:30 م'), ['21:30']);
  assert.deepEqual(findTimes('الساعة 9 ص'), ['09:00']);
});

test('an Arabic list that says it is partial is not reported as dropping events, however it is said', () => {
  for (const header of [
    'أهم المواعيد',
    'أول موعدين',
    'ملخص مواعيدك',
    'المواعيد المهمة',
    'أقرب مواعيدك',
  ])
    assert.deepEqual(kinds(`${header} بكرة:\n- 9:30 ستاند أب\n- 12:30 غداء`), [], header);
});

test('a wrong count is caught in Arabic, in both digit shapes', () => {
  assert.deepEqual(kinds('عندك ٥ مواعيد بكرة.'), ['wrong_count']);
  assert.deepEqual(kinds('عندك 5 مواعيد بكرة.'), ['wrong_count']);
  assert.deepEqual(kinds('عندك ٣ مواعيد بكرة.'), [], 'the right count is not a problem');
});

/*
 * The clock rule sees Arabic-Indic digits, and that is what makes it safe: whether a clock is in
 * front of م or ص is decided after normalizeDigits, so ٩:٣٠ م is a clock and ٥ م after "المسافة" is
 * a distance. Move that normalization below the clock rules, or narrow it, and each of these flips
 * to a phantom time or a missed one with nothing else in this file noticing.
 */
test('the clock rule reads Arabic-Indic digits as the same clock', () => {
  assert.deepEqual(findTimes('الساعة ٩ م'), ['21:00']);
  assert.deepEqual(findTimes('الساعة ٩:٣٠ م'), ['21:30']);
  assert.deepEqual(findTimes('٩:٣٠ م'), ['21:30']);
  assert.deepEqual(findTimes('الساعة ٩ ص'), ['09:00']);
  assert.deepEqual(findTimes('المواعيد الساعة ٩:٣٠ مساءً'), ['21:30']);
  assert.deepEqual(findTimes('المسافة ٥ م من البيت'), []);
  assert.deepEqual(findTimes('صفحة ٧ ص'), []);
});

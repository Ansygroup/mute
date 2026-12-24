import assert from 'node:assert/strict';
import test from 'node:test';
import { approvedBy, askCopy, consentFrom, isAffirmative } from '../src/frame/ask-consent.ts';

// The card used to send on a 900ms press timer while its copy said "say yes" and "say nothing and
// nothing sends". These are the cases that hold the copy and the behaviour to the same fact.

test('a silent hold sends nothing', () => {
  // The regression: holding the circle without a word approved the action.
  const consent = consentFrom({ heard: [], listening: true });
  assert.equal(consent, 'silent');
  assert.equal(approvedBy(consent), false);
});

test('a hold that lands only whitespace or a failed transcription sends nothing', () => {
  for (const heard of [[''], ['   '], ['...']])
    assert.equal(approvedBy(consentFrom({ heard, listening: true })), false);
});

test('a heard yes sends, in either language', () => {
  for (const heard of [['yes'], ['Yes, go ahead.'], ['أيوه'], ['نعم'], ['تمام', 'موافق']])
    assert.equal(
      approvedBy(consentFrom({ heard: [heard.join(' ')], listening: true })),
      true,
      `"${heard.join(' ')}" should be a yes`,
    );
});

test('a heard no sends nothing, and so does anything that is not a yes', () => {
  for (const heard of [['no'], ['not now'], ['لا'], ['استنى']])
    assert.equal(
      approvedBy(consentFrom({ heard: [heard.join(' ') as string], listening: true })),
      false,
      `"${heard.join(' ')}" should not be a yes`,
    );
});

test('a yes inside a longer sentence still counts, and a refusal that contains one does not win', () => {
  assert.equal(isAffirmative('ok, send it to him'), true);
  assert.equal(isAffirmative('no, do not do it'), false);
});

test('a build that cannot hear takes the press and says the press is the yes', () => {
  const consent = consentFrom({ heard: [], listening: false });
  assert.equal(consent, 'pressed');
  assert.equal(approvedBy(consent), true);
  const copy = askCopy(false);
  assert.match(copy.safe, /the hold is the yes/);
  assert.ok(!/say yes/i.test(copy.hold), 'a build that cannot hear must not ask for a spoken yes');
});

test('the copy for a build that can hear never promises a press', () => {
  const copy = askCopy(true);
  assert.match(copy.hold, /say yes/i);
  assert.match(copy.safe, /nothing sends/i);
  assert.ok(!/hold is the yes/i.test(copy.safe));
});

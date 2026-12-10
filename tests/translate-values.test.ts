import assert from 'node:assert/strict';
import test from 'node:test';

import { protectValues, restoreValues } from '../src/server/translate-values.ts';

// A translation that changes a time, a price or a number is worse than a clumsy sentence: the
// Client hears a different appointment. These cases are the ones the owner actually says.

test('a time stays the same value through the mask', () => {
  const protectedText = protectValues('I will call you at 3:30 pm tomorrow.');
  assert.deepEqual(protectedText.values, ['3:30 pm']);
  assert.equal(protectedText.masked, 'I will call you at <T1> tomorrow.');
  assert.equal(
    restoreValues('سأكلمك الساعة <T1> غدا.', protectedText.values),
    'سأكلمك الساعة 3:30 pm غدا.',
  );
});

test('a price keeps its currency and its thousands separator', () => {
  const protectedText = protectValues('The total is $1,200 for the first month.');
  assert.deepEqual(protectedText.values, ['$1,200']);
  assert.equal(
    restoreValues('الإجمالي <P1> للشهر الأول.', protectedText.values),
    'الإجمالي $1,200 للشهر الأول.',
  );
});

test('a date written with slashes is one value, not three numbers', () => {
  const protectedText = protectValues('The meeting is on 12/03/2027 at 09:15.');
  assert.deepEqual(protectedText.values, ['12/03/2027', '09:15']);
  assert.equal(
    restoreValues('الاجتماع <D1> الساعة <T2>.', protectedText.values),
    'الاجتماع 12/03/2027 الساعة 09:15.',
  );
});

test('a bare number stays a number, including a decimal', () => {
  const protectedText = protectValues('We need 3 units, and the rate is 2.5 percent.');
  assert.deepEqual(protectedText.values, ['3', '2.5']);
});

test('a number written with its unit keeps the unit', () => {
  const protectedText = protectValues('That is 500 EGP per visit.');
  assert.deepEqual(protectedText.values, ['500 EGP']);
});

test('an arabic sentence protects the values the same way', () => {
  const protectedText = protectValues('السعر 3,500 جنيه والميعاد 20/12 الساعة 5:00.');
  assert.deepEqual(protectedText.values, ['3,500', '20/12', '5:00']);
  assert.equal(protectedText.masked, 'السعر <N1> جنيه والميعاد <D2> الساعة <T3>.');
});

test('a line with no value comes back untouched', () => {
  const protectedText = protectValues('Thanks, talk soon.');
  assert.deepEqual(protectedText.values, []);
  assert.equal(protectedText.masked, 'Thanks, talk soon.');
  assert.equal(restoreValues('Thanks, talk soon.', []), 'Thanks, talk soon.');
});

test('every value survives ten sentences, and none is dropped', () => {
  const sentences = [
    'Call me at 3:30 pm.',
    'The price is $1,200.',
    'We meet on 12/03/2027.',
    'It takes 45 minutes.',
    'That is 500 EGP.',
    'Send 2 files by 09:15.',
    'The rate is 2.5 percent.',
    'Invoice 4 is due.',
    'Book 3 seats for 20/12.',
    'The deposit is £300.',
  ];
  let protectedCount = 0;
  for (const sentence of sentences) {
    const protectedText = protectValues(sentence);
    const restored = restoreValues(protectedText.masked, protectedText.values);
    assert.equal(restored, sentence, sentence);
    protectedCount += protectedText.values.length;
  }
  assert.equal(protectedCount, 12);
});

test('a marker that the translation dropped is reported, not silently lost', () => {
  assert.throws(() => restoreValues('الساعة غدا.', ['3:30 pm']), /dropped 1 value/);
});

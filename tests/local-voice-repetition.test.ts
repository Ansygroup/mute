import assert from 'node:assert/strict';
import test from 'node:test';
import { collapseRepetition } from '../src/providers/local-voice/repetition.ts';

/*
 * The shape that produced this guard: seven seconds of Egyptian Arabic came
 * back from the recognizer as "من الهاتف" twenty times.
 */
test('a phrase the recognizer repeated until it ran out of audio collapses to one', () => {
  const heard = Array.from({ length: 20 }, () => 'من الهاتف').join(' ');
  assert.equal(collapseRepetition(heard), 'من الهاتف');
});

test('a longer unit repeating also collapses', () => {
  const heard = Array.from({ length: 6 }, () => 'الموضوع مش كليب').join(' ');
  assert.equal(collapseRepetition(heard), 'الموضوع مش كليب');
});

/*
 * The other direction matters more: mangling what a person actually said is
 * worse than leaving a loop in.
 */
test('a short repetition a person says on purpose is left alone', () => {
  for (const said of ['لا لا لا', 'بص بص بص', 'يلا يلا'])
    assert.equal(collapseRepetition(said), said);
});

test('four repeats stay, because that is still speech', () => {
  const said = 'لا لا لا لا';
  assert.equal(collapseRepetition(said), said);
});

test('an ordinary sentence is returned untouched', () => {
  const said = 'أنا قولت أعمله يعني اللي أنا أقدر عليه والموضوع مش سهل';
  assert.equal(collapseRepetition(said), said);
});

test('a loop in the middle collapses without losing the words around it', () => {
  const said = `خليها تعمل كده ${Array.from({ length: 12 }, () => 'من الهاتف').join(' ')} ونشوف نورا باعته تقولنا إيه`;
  assert.equal(collapseRepetition(said), 'خليها تعمل كده من الهاتف ونشوف نورا باعته تقولنا إيه');
});

test('two separate loops both collapse', () => {
  const said = `${Array.from({ length: 7 }, () => 'من الهاتف').join(' ')} كلام ${Array.from({ length: 9 }, () => 'من الهاتف').join(' ')}`;
  assert.equal(collapseRepetition(said), 'من الهاتف كلام من الهاتف');
});

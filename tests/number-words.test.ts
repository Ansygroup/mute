import assert from 'node:assert/strict';
import test from 'node:test';
import { digitsForNumberWords } from '../src/server/number-words.ts';

test('a number said as words is written as the number it names', () => {
  assert.equal(
    digitsForNumberWords('The building was finished in two thousand and nineteen.'),
    'The building was finished in 2019.',
  );
  assert.equal(
    digitsForNumberWords('That is one thousand two hundred dollars.'),
    'That is 1200 dollars.',
  );
  assert.equal(
    digitsForNumberWords('We need three hundred and forty-two units.'),
    'We need 342 units.',
  );
  assert.equal(digitsForNumberWords('The job takes twenty-one days.'), 'The job takes 21 days.');
});

test('a number the model had read as a different number keeps its digits', () => {
  assert.equal(digitsForNumberWords('not one hundred and five.'), 'not 105.');
  assert.equal(digitsForNumberWords('about forty square metres'), 'about 40 square metres');
});

test('two numbers with a word between them are left as two numbers', () => {
  assert.equal(
    digitsForNumberWords('The delivery will arrive between nine and eleven.'),
    'The delivery will arrive between 9 and 11.',
  );
});

test('a line with no number said as words comes back exactly as it was', () => {
  const line = 'Please do not touch the electrical panel without gloves, 09:15 or 12/03/2027.';
  assert.equal(digitsForNumberWords(line), line);
  assert.equal(digitsForNumberWords('Thanks, talk soon.'), 'Thanks, talk soon.');
});

test('a word that only looks like a number is left alone', () => {
  assert.equal(
    digitsForNumberWords('the second option is cheaper'),
    'the second option is cheaper',
  );
  assert.equal(digitsForNumberWords('someone will call'), 'someone will call');
  assert.equal(digitsForNumberWords('thousandths of a millimetre'), 'thousandths of a millimetre');
});

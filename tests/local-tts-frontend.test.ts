// The Arabic front end is a port of the reference implementation that ships with
// The voice model, so it is checked against the reference itself rather than
// Against a second opinion.
//
// Tests/fixtures/arabic-frontend.json holds, for 42 assistant-style sentences:
// The number expansion the reference produces, and the phoneme symbols, ids and
// Stress the reference produces for the diacritized text. Any drift in the rules
// Shows up here as a token mismatch, which is exactly the failure that would
// Make the voice read a word wrongly without anyone noticing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { splitPhrases } from '../src/providers/local-tts/arabic.ts';
import { expandNumbers, numberWords } from '../src/providers/local-tts/numbers.ts';
import { SYMBOLS, symbolsMatchModel, tokenize } from '../src/providers/local-tts/text.ts';
import { joinWav, speechChunks, toWav } from '../src/providers/local-tts/engine.ts';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/arabic-frontend.json', import.meta.url), 'utf8'),
) as {
  symbols: string[];
  numbers: { in: string; out: string }[];
  rules: { diacritized: string; symbols: string[]; stress: number[]; ids: number[] }[];
};

test('the phoneme inventory is the one the checkpoint was trained with', () => {
  assert.deepEqual(SYMBOLS, fixture.symbols);
  assert.equal(SYMBOLS.length, 49);
  assert.equal(symbolsMatchModel(fixture.symbols), true);
  // A reordered or shortened inventory would silently mispronounce everything.
  assert.equal(symbolsMatchModel([...fixture.symbols].reverse()), false);
  assert.equal(symbolsMatchModel(fixture.symbols.slice(1)), false);
});

test('numbers are read as the reference reads them', () => {
  for (const row of fixture.numbers)
    assert.equal(expandNumbers(row.in), row.out, `number expansion of ${row.in}`);
  assert.equal(numberWords(0), 'صفر');
  assert.equal(numberWords(2_500_000), 'مليونان وخمسمائة ألف');
});

test('the rules give the reference phonemes and stress, token by token', () => {
  for (const row of fixture.rules) {
    const phrases = splitPhrases(row.diacritized).map((phrase) => phrase.phrase);
    const tokens = tokenize(row.diacritized, phrases);
    assert.ok(tokens, `tokens for ${row.diacritized}`);
    assert.deepEqual(tokens.symbols, row.symbols, `symbols for ${row.diacritized}`);
    assert.deepEqual(tokens.ids, row.ids, `ids for ${row.diacritized}`);
    assert.deepEqual(tokens.stress, row.stress, `stress for ${row.diacritized}`);
  }
});

test('text with nothing to say produces no tokens', () => {
  assert.equal(tokenize('...', []), null);
  assert.equal(tokenize('', []), null);
  assert.equal(tokenize('123', []), null);
});

test('a reply is spoken sentence by sentence', () => {
  const chunks = speechChunks('تم إرسال التقرير. وسأجهز ملخصًا قصيرًا. هل تريد المزيد؟');
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0], 'تم إرسال التقرير.');
  assert.deepEqual(speechChunks('   '), []);
});

test('a long sentence is split at its clauses', () => {
  const long = `${'كلمة '.repeat(60)}، ${'أخرى '.repeat(40)}.`;
  const chunks = speechChunks(long);
  assert.ok(chunks.length >= 2, 'the long sentence is read in pieces');
  for (const chunk of chunks) assert.ok(chunk.length <= 240);
});

test('audio is joined without losing a sample', () => {
  const first = toWav(Float32Array.from([0, 0.5, -0.5]));
  const second = toWav(Float32Array.from([1, -1]));
  assert.equal(first.length, 44 + 6);
  assert.equal(first.readUInt32LE(24), 24_000, 'the sample rate is in the header');
  const joined = joinWav([first, second]);
  assert.equal(joined.length, 44 + 10);
  assert.equal(joined.readUInt32LE(40), 10, 'the data chunk covers every sample');
  assert.equal(joined.readInt16LE(50), 32767, 'the second file follows the first');
});

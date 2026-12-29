import assert from 'node:assert/strict';
import test from 'node:test';
import { needsScriptRetry, transcriptScript } from '../src/shared/voice-language.ts';
import { browserHandoffInputs } from '../src/shared/browser-handoff.ts';
import { trimToolResult } from '../src/shared/tool-result-trim.ts';
import { words } from '../src/server/episodic-memory.ts';

test('dominant script wins over a stray word', () => {
  assert.equal(transcriptScript('वेरिफिकेशन टूल موضوع'), 'other');
  assert.equal(transcriptScript('موضوع الواسبر في Mute'), 'arabic');
  assert.equal(transcriptScript(''), 'none');
});

test('expected script catches a Latin transcript of Arabic speech', () => {
  assert.equal(needsScriptRetry('do manus por corcera', 'arabic'), true);
  assert.equal(needsScriptRetry('do manus por corcera'), false);
  assert.equal(needsScriptRetry('वेरिफिकेशन टूल'), true);
  assert.equal(needsScriptRetry('12345', 'arabic'), false);
});

test('browser handoff input is bounded', () => {
  assert.equal(browserHandoffInputs.safeParse([{ type: 'copy' }]).success, true);
  assert.equal(
    browserHandoffInputs.safeParse(Array.from({ length: 129 }, () => ({ type: 'copy' }))).success,
    false,
  );
  assert.equal(
    browserHandoffInputs.safeParse([{ type: 'text', text: 'x'.repeat(100_001) }]).success,
    false,
  );
  assert.equal(
    browserHandoffInputs.safeParse([{ type: 'wheel', deltaX: 0, deltaY: 100_001 }]).success,
    false,
  );
});

test('trim never leaves a lone surrogate half', () => {
  const small = { maxChars: 100, headChars: 30, tailChars: 20 };
  const head = `${'a'.repeat(29)}\u{1F600}${'m'.repeat(200)}${'E'.repeat(20)}`;
  const out = trimToolResult(head, 'r.txt', small);
  assert.equal(out.trimmed, true);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(out.text));
  assert.ok(!/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(out.text));
});

test('episodic words cover more than Latin and Arabic', () => {
  assert.deepEqual(words('Привет мир'), ['привет', 'мир']);
  assert.deepEqual(words('café résumé'), ['café', 'résumé']);
  assert.deepEqual(words('東京 大阪'), ['東', '京', '大', '阪']);
  assert.deepEqual(words('موضوع الواسبر'), ['موضوع', 'الواسبر']);
  assert.deepEqual(words('a %_ b'), []);
});

// Devanagari, Tamil, Bengali and Thai write their vowels as combining marks, so a word class of
// Letters and digits alone broke every Indic word at its vowel signs: वेरिफिकेशन came back as
// "शन", a suffix fragment that then went to ILIKE ANY and matched unrelated rows, and যাচাই came
// Back as nothing at all and fell through to the recent rows. These are sentences a native speaker
// Writes.
test('episodic words keep Indic words whole, marks included', () => {
  assert.deepEqual(words('वेरिफिकेशन टूल यहाँ है'), ['वेरिफिकेशन', 'टूल', 'यहाँ', 'है']);
  assert.deepEqual(words('சரிபார்ப்பு கருவி'), ['சரிபார்ப்பு', 'கருவி']);
  assert.deepEqual(words('যাচাই টুল'), ['যাচাই', 'টুল']);
  assert.deepEqual(words('การตรวจสอบเครื่องมือ'), ['การตรวจสอบเครื่องมือ']);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { words } from '../src/server/episodic-memory.ts';

/*
 * The word class behind the recall's ILIKE fallback. A query that yields no words never reaches
 * that fallback: it drops to the recent rows and says nothing about it, so the failure looks like
 * "the record had nothing" rather than "the search could not run". These are sentences a speaker of
 * each script would write.
 */
test('Indic words stay whole, marks included', () => {
  assert.deepEqual(words('वेरिफिकेशन टूल यहाँ है'), ['वेरिफिकेशन', 'टूल', 'यहाँ', 'है']);
  assert.deepEqual(words('சரிபார்ப்பு கருவி'), ['சரிபார்ப்பு', 'கருவி']);
  assert.deepEqual(words('যাচাই টুল'), ['যাচাই', 'টুল']);
  assert.deepEqual(words('การตรวจสอบเครื่องมือ'), ['การตรวจสอบเครื่องมือ']);
});

test('the scripts that already worked are unchanged', () => {
  assert.deepEqual(words('Switch the memory work onto its own branch'), [
    'switch',
    'the',
    'memory',
    'work',
    'onto',
    'its',
  ]);
  assert.deepEqual(words('موضوع الواسبر'), ['موضوع', 'الواسبر']);
});

test('one CJK character is a word, and a wildcard is still not', () => {
  assert.deepEqual(words('会議の準備'), ['会', '議', 'の', '準', '備']);
  assert.deepEqual(words('a %_ b'), []);
});

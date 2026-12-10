import assert from 'node:assert/strict';
import test from 'node:test';
import { languageHoldCharacters, languageStep } from '../src/providers/pi/language-guard.ts';

test('nothing is decided before the first sentence ends', () => {
  assert.equal(languageStep('The capital of Fra', 'English', false), 'wait');
});

test('a correct first sentence is released', () => {
  assert.equal(languageStep('Paris is the capital of France.', 'English', false), 'release');
});

test('a wrong first sentence asks for one regeneration', () => {
  assert.equal(languageStep('باريس هي عاصمة فرنسا.', 'English', false), 'regenerate');
});

test('a wrong second attempt is released and marked, never looped', () => {
  assert.equal(languageStep('باريس هي عاصمة فرنسا.', 'English', true), 'mismatch');
});

test('eighty characters decide even without punctuation', () => {
  assert.equal(languageStep('x'.repeat(languageHoldCharacters), 'English', false), 'release');
});

test('no required language releases at once', () => {
  assert.equal(languageStep('', undefined, false), 'release');
});

test('an Arabic reply to an Arabic question is released', () => {
  assert.equal(languageStep('القاهرة هي العاصمة.', 'Arabic', false), 'release');
});

test('the hold never runs past the first punctuation', () => {
  assert.equal(languageStep('Ready? yes', 'English', false), 'release');
  assert.equal(languageStep('خطأ؟ نعم', 'English', false), 'regenerate');
});

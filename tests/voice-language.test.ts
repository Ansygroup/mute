// A transcript in the wrong script is a language-detection failure.
// A short Arabic note read as Hindi, Russian or Portuguese reached the user as garbage.
// The audio is read again with the language pinned before anything is delivered.

import assert from 'node:assert/strict';
import test from 'node:test';
import { needsArabicRetry, transcriptScript } from '../src/shared/voice-language.ts';

test('a transcript in the speaker\'s own scripts is delivered as it is', () => {
  assert.equal(transcriptScript('الرابط حطها في عشان انا ما ادري'), 'arabic');
  assert.equal(transcriptScript('content reward hope clipper'), 'latin');
  assert.equal(transcriptScript('موضوع الواسبر بفلوه في Mute'), 'arabic');
  assert.equal(needsArabicRetry('عادي هو يكلمني'), false);
  assert.equal(needsArabicRetry('workflow you are mute'), false);
});

test('a transcript in another script asks for the pinned reading', () => {
  assert.equal(transcriptScript('वाला रकस का मध्य है'), 'other');
  assert.equal(transcriptScript('Забысташка'), 'other');
  assert.equal(transcriptScript('क्लेवर कंटेंट रिवॉर्ड'), 'other');
  assert.equal(needsArabicRetry('वेरिफिकेशन टूल'), true);
  assert.equal(needsArabicRetry('do manus por corcera'), false);
});

test('empty and punctuation-only text is not a wrong language', () => {
  assert.equal(transcriptScript(''), 'none');
  assert.equal(transcriptScript(' ... '), 'none');
  assert.equal(transcriptScript('12345'), 'none');
  assert.equal(needsArabicRetry(''), false);
  assert.equal(needsArabicRetry('12345'), false);
});

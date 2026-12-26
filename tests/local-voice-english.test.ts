import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ENGLISH_FILES,
  englishDirectory,
  englishModelBytes,
  speaksEnglish,
} from '../src/providers/local-tts/english.ts';
import { resample, toWav } from '../src/providers/local-tts/engine.ts';
import { voiceFor } from '../src/providers/local-tts/index.ts';

test('a reply is spoken by the voice that can say it', () => {
  // Arabic stays with the Arabic voice, which already rewrites a Latin word inside it.
  assert.equal(speaksEnglish('تم، خلصت التقرير وبعته على إيميلك.'), false);
  assert.equal(speaksEnglish('ابعت الPDF على WhatsApp قبل ما أنام'), false);
  // A sentence that is English is English, however short.
  assert.equal(speaksEnglish('Anything else?'), true);
  assert.equal(speaksEnglish('I finished the report and sent it to your email.'), true);
  // The script that carries the sentence decides, not the presence of one foreign word.
  assert.equal(speaksEnglish('تم إرسال الملف. I will call you tomorrow.'), true);
  assert.equal(speaksEnglish('راجع الreport بكرة الصبح لو سمحت'), false);
  // Nothing to say is not a reason to fetch the English voice.
  assert.equal(speaksEnglish(''), false);
  assert.equal(speaksEnglish('123 ٤٥٦ …'), false);
});

test('the English voice is pinned by revision, size and checksum', () => {
  assert.equal(ENGLISH_FILES.length, 3);
  for (const file of ENGLISH_FILES) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/, `${file.name} has no usable checksum`);
    assert.ok(file.bytes > 0, `${file.name} has no size`);
    assert.match(file.url, /\/resolve\/[0-9a-f]{40}\//, `${file.name} is not pinned to a revision`);
    assert.doesNotMatch(file.url, /\/resolve\/main\//, `${file.name} follows a moving branch`);
  }
  // The download a person pays for on first use, kept in the same order as the Arabic voice.
  assert.equal(
    englishModelBytes,
    ENGLISH_FILES.reduce((total, file) => total + file.bytes, 0),
  );
  assert.ok(englishModelBytes < 45 * 1024 * 1024, 'the English voice grew past 45 MB');
});

test('the English files sit beside the Arabic ones, never over them', () => {
  assert.equal(englishDirectory('/voices'), '/voices/en-us');
  assert.notEqual(englishDirectory('/voices'), '/voices');
});

test('a voice trained at another rate still speaks in the one format a reply is joined in', () => {
  const samples = Float32Array.from({ length: 2205 }, (_, index) => Math.sin(index / 10));
  const up = resample(samples, 22_050, 24_000);
  assert.equal(up.length, 2400);
  const down = resample(samples, 24_000, 22_050);
  assert.equal(down.length, 2026);
  // The same rate is left alone, and a nonsense rate is not a reason to lose the audio.
  assert.equal(resample(samples, 24_000, 24_000), samples);
  assert.equal(resample(samples, 0, 24_000), samples);
  const wav = toWav(up, 24_000);
  assert.equal(wav.readUInt32LE(24), 24_000);
  assert.equal(wav.length, 44 + up.length * 2);
});

test('the voice a person picked is the voice that speaks, whatever the script says', () => {
  // The defect this closes: the caller passed the choice and the receiver ignored it, so picking
  // Standard Arabic read a mixed reply's English sentences in a second voice, and picking English
  // produced audio identical to picking Arabic. The two choices must route differently on the same
  // text, which is the only assertion that catches a picker that does nothing.
  const englishSentence = 'I will call you tomorrow.';
  const arabicSentence = 'هكلمك بكرة الصبح.';
  assert.equal(voiceFor(englishSentence, { voice: 'local:ar-msa' }), 'arabic');
  assert.equal(voiceFor(englishSentence, { voice: 'local:en-us' }), 'english');
  assert.equal(voiceFor(arabicSentence, { voice: 'local:ar-msa' }), 'arabic');
  assert.equal(voiceFor(arabicSentence, { voice: 'local:en-us' }), 'english');
  // With no choice made, the script decides - the default path, unchanged.
  assert.equal(voiceFor(englishSentence), 'english');
  assert.equal(voiceFor(arabicSentence), 'arabic');
});

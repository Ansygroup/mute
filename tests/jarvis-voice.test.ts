import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FRAME_MS, FRAME_SAMPLES } from '../src/providers/local-voice/jarvis/silero.ts';
import {
  editDistance,
  matchWake,
  normalizeArabic,
} from '../src/providers/local-voice/jarvis/wake.ts';
import { concat, readWav, resample, writeWav } from '../src/providers/local-voice/jarvis/wav.ts';

// The rules that were fixed during the measurement, held here so a later change to the
// Matcher cannot quietly undo them. No model is loaded: these are the pure parts of the
// Loop, which is why they can run in the ordinary test pass.

test('the Arabic is normalised the way the matcher expects', () => {
  assert.equal(normalizeArabic('يَا مَيُوت، إيه الأخبار؟'), 'يا ميوت ايه الاخبار');
  assert.equal(normalizeArabic('إيه الأخبار'), 'ايه الاخبار');
  assert.equal(normalizeArabic('على مَصطفى'), 'علي مصطفي');
  assert.equal(normalizeArabic('  تمام   '), 'تمام');
  assert.equal(normalizeArabic('Mute'), 'mute');
});

test('the call and the name wake it', () => {
  assert.equal(matchWake('يا ميوت، إيه الأخبار النهاردة؟').heard, true);
  assert.equal(matchWake('يا موت').heard, true);
  assert.equal(matchWake('hey mute').heard, true);
});

test('the merged form wakes it only at the start of the utterance', () => {
  // Whisper writes "يا ميوت" as one token often enough that the merged form has to count.
  assert.equal(matchWake('يميوت، افتح لي ملف المشروع').heard, true);
  // Anywhere else, "يموت" is the ordinary verb: this clip woke the assistant before the fix.
  assert.equal(matchWake('الفيلم ده يموت من الضحك').heard, false);
  assert.equal(matchWake('كلام يميوت').heard, false);
});

test('a plain sentence never wakes it', () => {
  assert.equal(matchWake('أنا رايح الشغل بكرة الصبح الساعة سبعة.').heard, false);
  assert.equal(matchWake('عايز أخلص التقرير قبل ما أنام.').heard, false);
  assert.equal(matchWake('').heard, false);
});

test('a name the owner adds counts when it is called', () => {
  assert.equal(matchWake('يا جارفيس', ['جارفيس']).heard, true);
  assert.equal(matchWake('يا جارفيس', []).heard, false);
});

test('the distance is the ordinary edit distance', () => {
  assert.equal(editDistance('ميوت', 'ميوت'), 0);
  assert.equal(editDistance('ميوت', 'ميوتت'), 1);
  assert.equal(editDistance('ميت', 'ميوت'), 1);
  assert.equal(editDistance('', 'اب'), 2);
});

test('the frame is the 32 ms the VAD is documented at', () => {
  assert.equal(FRAME_SAMPLES, 512);
  assert.equal(FRAME_MS, 32);
});

test('a WAV written by the loop reads back as the same samples', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-wav-'));
  const path = join(directory, 'round-trip.wav');
  const samples = Float32Array.from([0, 0.5, -0.5, 0.25, -0.25, 1, -1]);
  writeWav(path, samples, 16000);
  const wave = readWav(path);
  assert.equal(wave.sampleRate, 16000);
  assert.equal(wave.samples.length, samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const expected = samples[index]!;
    assert.ok(Math.abs(wave.samples[index]! - expected) < 1 / 16000, `sample ${index}`);
  }
});

test('a file that is not a WAV is refused by name', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-wav-'));
  const path = join(directory, 'not-a-wave.wav');
  await writeFile(path, Buffer.from('this is not audio at all'));
  assert.throws(() => readWav(path), /is not a WAV file/);
});

test('resampling to 16 kHz keeps the duration', () => {
  const at48 = new Float32Array(4800);
  const at16 = resample(at48, 48000, 16000);
  assert.equal(at16.length, 1600);
  assert.equal(resample(at48, 48000, 48000), at48);
});

test('concat keeps every sample in order', () => {
  const joined = concat([Float32Array.from([1, 2]), Float32Array.from([3])]);
  assert.deepEqual(Array.from(joined), [1, 2, 3]);
});

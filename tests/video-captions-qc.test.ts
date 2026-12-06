import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAss, groupCaptionWords, parseWhisperWords } from '../src/shared/video-captions.ts';
import {
  cutFilter,
  keepSpans,
  loudnormFilter,
  measureFilter,
  parseLoudness,
  silenceSpans,
  verticalFilter,
} from '../src/shared/video-cut.ts';
import { buildQcReport } from '../src/shared/video-qc.ts';
import { availableMemory, chooseDecode, cpuLimit } from '../src/shared/video-memory.ts';

const arabic = ['لا', 'إله', 'إلا', 'الله', 'الله', 'أكبر'];

test('captions: grouping never splits or alters a word', () => {
  const words = arabic.map((text, index) => ({
    text,
    start: index * 0.3,
    end: index * 0.3 + 0.25,
  }));
  const cues = groupCaptionWords(words, { maxCharacters: 10, maxSeconds: 5, maxGapSeconds: 1 });
  assert.ok(cues.length > 1);
  assert.deepEqual(
    cues.flatMap((cue) => cue.text.split(' ')),
    arabic,
  );
  for (const cue of cues) assert.ok(!/[\u200b-\u200f\u202a-\u202e]/.test(cue.text));
});

test('captions: a long gap or a long cue starts a new cue', () => {
  const cues = groupCaptionWords([
    { text: 'one', start: 0, end: 0.4 },
    { text: 'two', start: 3, end: 3.4 },
  ]);
  assert.equal(cues.length, 2);
});

test('captions: the ASS file keeps Arabic text byte for byte and escapes override braces', () => {
  const ass = buildAss(
    [
      { text: 'لا إله إلا الله', start: 0, end: 1.5 },
      { text: 'a {b} c', start: 1.5, end: 2 },
    ],
    { width: 1080, height: 1920 },
  );
  assert.ok(ass.includes(',لا إله إلا الله\n'));
  assert.ok(ass.includes('Dialogue: 0,0:00:00.00,0:00:01.50,'));
  assert.ok(ass.includes('a \\{b\\} c'));
  assert.ok(ass.includes('Noto Sans Arabic'));
});

const clean = {
  decodeErrors: '',
  filterLog:
    'Summary:\n  Integrated loudness:\n    I:         -14.2 LUFS\n  True peak:\n    Peak:       -1.3 dBFS\n',
  durationSeconds: 12,
  hasAudio: true,
};

test('qc: a missing caption pass is a named failure when captions were asked for', () => {
  const report = buildQcReport({
    ...clean,
    captionsRequested: true,
    captions: { state: 'not_configured', detail: 'whisper.cpp is not set up' },
  });
  assert.equal(report.passed, false);
  const captions = report.checks.find((check) => check.name === 'captions');
  assert.equal(captions?.status, 'fail');
  assert.match(captions?.detail ?? '', /^captions_skipped_not_configured/);
});

test('qc: a failed caption pass is named, and unrequested captions are skipped not passed', () => {
  const failed = buildQcReport({
    ...clean,
    captionsRequested: true,
    captions: { state: 'failed', detail: 'exit 1' },
  });
  assert.match(
    failed.checks.find((check) => check.name === 'captions')?.detail ?? '',
    /^captions_failed/,
  );
  const off = buildQcReport({
    ...clean,
    captionsRequested: false,
    captions: { state: 'not_requested' },
  });
  assert.equal(off.checks.find((check) => check.name === 'captions')?.status, 'skipped');
  assert.equal(off.passed, true);
});

test('qc: black, frozen, quiet and undecodable files fail with their times', () => {
  const report = buildQcReport({
    decodeErrors: 'error while decoding',
    filterLog:
      'black_start:2.5 black_end:3\nlavfi.freezedetect.freeze_start: 4.1\nSummary:\n    I:         -40.0 LUFS\n    Peak:       -9.0 dBFS\n',
    durationSeconds: 10,
    hasAudio: true,
    captionsRequested: false,
    captions: { state: 'not_requested' },
  });
  const status = Object.fromEntries(report.checks.map((check) => [check.name, check.status]));
  assert.deepEqual(status, {
    decode: 'fail',
    black_frames: 'fail',
    frozen_frames: 'fail',
    audio_level: 'fail',
    duration: 'pass',
    captions: 'skipped',
  });
  assert.equal(report.passed, false);
});

test('qc: loudness that was not measured is a failure, silence-free video without audio is skipped', () => {
  const noMeasure = buildQcReport({
    ...clean,
    filterLog: '',
    captionsRequested: false,
    captions: { state: 'not_requested' },
  });
  assert.equal(noMeasure.checks.find((check) => check.name === 'audio_level')?.status, 'fail');
  const silent = buildQcReport({
    ...clean,
    hasAudio: false,
    captionsRequested: false,
    captions: { state: 'not_requested' },
  });
  assert.equal(silent.checks.find((check) => check.name === 'audio_level')?.status, 'skipped');
});

test('whisper words: a token without a leading space joins the word before it', () => {
  const words = parseWhisperWords({
    transcription: [
      { text: ' ال', offsets: { from: 0, to: 200 } },
      { text: 'سلام', offsets: { from: 200, to: 600 } },
      { text: ' [_BEG_]', offsets: { from: 600, to: 610 } },
      { text: ' hello', offsets: { from: 700, to: 900 } },
    ],
  });
  assert.deepEqual(words, [
    { text: 'السلام', start: 0, end: 0.6 },
    { text: 'hello', start: 0.7, end: 0.9 },
  ]);
});

test('cut: silences become keep spans with padding, and the filter concatenates them', () => {
  const log = 'silence_start: 2\nsilence_end: 4 | silence_duration: 2\nsilence_start: 9';
  const silences = silenceSpans(log, 10);
  assert.deepEqual(silences, [
    { start: 2, end: 4 },
    { start: 9, end: 10 },
  ]);
  const keep = keepSpans(silences, 10);
  assert.deepEqual(keep, [
    { start: 0, end: 2.12 },
    { start: 3.88, end: 9.12 },
  ]);
  const filter = cutFilter(keep, true);
  assert.match(filter, /concat=n=2:v=1:a=1\[cv\]\[ca\]/);
  assert.match(filter, /\[ca\]loudnorm=I=-14:TP=-1\.5:LRA=11\[aout\]/);
  const normLog =
    'noise {\n"input_i" : "-27.80",\n"input_tp" : "-22.00",\n"input_lra" : "0.10",\n"input_thresh" : "-38.00",\n"target_offset" : "0.10"\n}';
  assert.match(
    loudnormFilter(parseLoudness(normLog)),
    /measured_I=-27\.80:.*:offset=0\.10:linear=true$/,
  );
  assert.equal(parseLoudness('no json here'), undefined);
  assert.match(measureFilter(keep), /concat=n=2:v=0:a=1,loudnorm=.*print_format=json\[m\]/);
  assert.match(cutFilter(keep, false), /concat=n=2:v=1:a=0\[cv\];/);
});

test('cut: a landscape source crops to 9:16 before scaling, a portrait one only fills', () => {
  assert.equal(verticalFilter(1920, 1080), 'crop=606:1080,scale=1080:1920,setsar=1');
  assert.match(verticalFilter(1080, 1920), /force_original_aspect_ratio=increase/);
});

const mebibyte = 1024 * 1024;

test('memory: the decode setting follows the memory that is free, and a shortfall is explained', () => {
  const medium = 1533763059;
  const small = 487601967;
  assert.deepEqual(chooseDecode(small, 3000 * mebibyte), { beam: 5 });
  assert.deepEqual(chooseDecode(medium, 4000 * mebibyte), { beam: 1 });
  assert.deepEqual(chooseDecode(medium, 2300 * mebibyte), { beam: 1 });
  const short = chooseDecode(medium, 1700 * mebibyte);
  assert.ok('error' in short);
  assert.match(
    short.error,
    /1700 MB available.*WHISPER_MODEL_SIZE=small.*raise the container memory/,
  );
});

test('memory: the smallest of the host and cgroup figures wins, and cpu.max sets the threads', () => {
  const files: Record<string, string> = {
    '/proc/meminfo': 'MemAvailable:    8000000 kB\n',
    '/sys/fs/cgroup/memory.max': '4294967296\n',
    '/sys/fs/cgroup/memory.current': '1073741824\n',
    '/sys/fs/cgroup/cpu.max': '200000 100000\n',
  };
  const read = (path: string) => files[path];
  assert.equal(availableMemory(read), 3221225472);
  assert.equal(
    availableMemory(() => undefined),
    undefined,
  );
  assert.equal(cpuLimit(read, 8), 2);
  assert.equal(
    cpuLimit(() => 'max 100000', 8),
    8,
  );
  assert.equal(
    cpuLimit(() => undefined, 3),
    3,
  );
});

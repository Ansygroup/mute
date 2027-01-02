import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test, { describe } from 'node:test';
import { createTranslator } from '../src/server/translator.ts';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createVoiceLogFile,
  failureCode,
  withSpeechTiming,
  withTranslateTiming,
  type SpeechLogLine,
  type TranslateLogLine,
  type VoiceLogLine,
} from '../src/server/voice-timing.ts';
import type { SpeechProvider } from '../src/ports/speech.ts';
import { engineFor } from '../src/ports/translator.ts';

const line =
  (text: string, model = 'stub-model') =>
  async () => ({ text, model });

/** The line as a translation, so the fields only a translation carries can be read. */
function translation(entry: VoiceLogLine): TranslateLogLine {
  assert.equal(entry.event, 'translate');
  return entry as TranslateLogLine;
}

/** The line as speech, so the fields only speech carries can be read. */
function speech(entry: VoiceLogLine): SpeechLogLine {
  assert.equal(entry.event, 'tts');
  return entry as SpeechLogLine;
}

describe('the translator picks the engine by direction', () => {
  test('arabic speech goes to the chat model, english speech to the local one', async () => {
    const calls: string[] = [];
    const translator = createTranslator({
      local: async (request) => {
        calls.push(`local:${request.from}->${request.to}`);
        return { text: 'محلي', model: 'opus-mt-en-ar' };
      },
      chat: async (request) => {
        calls.push(`chat:${request.from}->${request.to}`);
        return { text: 'chat', model: 'chat-model' };
      },
      // The engine in the local slot is the en->ar model, so the check names that pair. The
      // direction is what this test is about, and an unanswered check now takes the chain, so the
      // answer is stated rather than defaulted.
      supportsLocal: (request) => request.from.startsWith('en') && request.to.startsWith('ar'),
    });

    const toEnglish = await translator.translate({ text: 'الجلسة اتأجلت', from: 'ar', to: 'en' });
    const toArabic = await translator.translate({
      text: 'The meeting moved',
      from: 'en',
      to: 'ar',
    });
    const unknown = await translator.translate({ text: '?', from: 'auto', to: 'en' });

    assert.equal(toEnglish.engine, 'model');
    assert.equal(toEnglish.model, 'chat-model');
    assert.equal(toArabic.engine, 'local');
    assert.equal(toArabic.model, 'opus-mt-en-ar');
    assert.equal(unknown.engine, 'model');
    assert.deepEqual(calls, ['chat:ar->en', 'local:en->ar', 'chat:auto->en']);
  });

  test('each direction reports the time its own engine took', async () => {
    const translator = createTranslator({
      local: async () => {
        await new Promise((done) => setTimeout(done, 25));
        return { text: 'محلي', model: 'opus-mt-en-ar' };
      },
      chat: async () => {
        await new Promise((done) => setTimeout(done, 60));
        return { text: 'chat', model: 'chat-model' };
      },
      // Both stubs answer any pair, so the local one is stated as supporting this one.
      supportsLocal: () => true,
    });

    const fast = await translator.translate({ text: 'a', from: 'en', to: 'ar' });
    const slow = await translator.translate({ text: 'b', from: 'ar', to: 'en' });

    assert.ok(fast.ms >= 20 && fast.ms < 60, `local took ${fast.ms}ms`);
    assert.ok(slow.ms >= 55, `chat took ${slow.ms}ms`);
  });
});

describe('the timing line', () => {
  test('carries the engine and the milliseconds, never the words', async () => {
    const lines: VoiceLogLine[] = [];
    const translator = withTranslateTiming(
      createTranslator({
        local: line('محلي'),
        chat: line('chat', 'chat-model'),
        supportsLocal: () => true,
      }),
      (entry) => lines.push(entry),
    );

    const result = await translator.translate({
      text: 'الجلسة اتأجلت للخميس',
      from: 'ar',
      to: 'en',
    });

    assert.equal(result.text, 'chat');
    assert.equal(lines.length, 1);
    const entry = lines[0];
    assert.equal(entry.event, 'translate');
    assert.equal(entry.ok, true);
    assert.equal(entry.engine, 'model');
    assert.equal(entry.from, 'ar');
    assert.equal(entry.to, 'en');
    assert.equal(typeof entry.translate_ms, 'number');
    const written = JSON.stringify(entry);
    assert.ok(!written.includes('الجلسة'), 'the line must not carry the spoken text');
    assert.ok(!('text' in entry), 'no text field');
  });

  test('a rate limited model is logged with its status and still reaches the caller', async () => {
    const lines: VoiceLogLine[] = [];
    const failure = Object.assign(new Error('rate limited'), { status: 429 });
    const translator = withTranslateTiming(
      createTranslator({
        local: line('محلي'),
        chat: async () => {
          throw failure;
        },
        supportsLocal: () => true,
      }),
      (entry) => lines.push(entry),
    );

    await assert.rejects(
      () => translator.translate({ text: 'الجلسة اتأجلت', from: 'ar', to: 'en' }),
      /rate limited/,
    );

    assert.equal(lines.length, 1);
    assert.equal(lines[0].ok, false);
    assert.equal(lines[0].error_code, '429');
    assert.equal(translation(lines[0]).engine, 'model');
  });
});

describe('speech timing', () => {
  const audio = { bytes: Buffer.from('x'), mimeType: 'audio/wav', fileName: 'a.wav' };
  const provider = (overrides: Partial<SpeechProvider> = {}): SpeechProvider => ({
    id: 'local-tts',
    configured: true,
    defaultVoice: 'ar_JO',
    synthesize: async () => audio,
    remoteTranscriptionConfigured: false,
    ...overrides,
  });

  test('one line per synthesized sentence, with the voice and the milliseconds', async () => {
    const lines: VoiceLogLine[] = [];
    const timed = withSpeechTiming(
      provider({
        synthesize: async () => {
          await new Promise((done) => setTimeout(done, 30));
          return audio;
        },
      }),
      (entry) => lines.push(entry),
    );

    await timed.synthesize('الجلسة اتأجلت');
    assert.equal(lines.length, 1);
    assert.equal(lines[0].event, 'tts');
    assert.equal(lines[0].provider, 'local-tts');
    assert.equal(lines[0].voice, 'ar_JO');
    assert.ok(lines[0].tts_ms >= 25, `tts_ms was ${lines[0].tts_ms}`);
    assert.ok(!JSON.stringify(lines[0]).includes('الجلسة'));
  });

  test('a streaming provider is timed chunk by chunk', async () => {
    const lines: VoiceLogLine[] = [];
    const timed = withSpeechTiming(
      provider({
        async *synthesizeStream() {
          for (const piece of ['a', 'b']) {
            await new Promise((done) => setTimeout(done, 20));
            yield { ...audio, fileName: `${piece}.wav` };
          }
        },
      }),
      (entry) => lines.push(entry),
    );

    const chunks = [];
    for await (const chunk of timed.synthesizeStream!('one two')) chunks.push(chunk);
    assert.equal(chunks.length, 2);
    assert.equal(lines.length, 2);
    assert.ok(lines.every((entry) => entry.event === 'tts' && entry.ok));
    const spoken = lines.map(speech);
    assert.ok(spoken[0].tts_ms >= 15 && spoken[1].tts_ms >= 15);
  });

  test('a failed synthesis is logged with its code', async () => {
    const lines: VoiceLogLine[] = [];
    const timed = withSpeechTiming(
      provider({
        synthesize: async () => {
          throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        },
      }),
      (entry) => lines.push(entry),
    );

    await assert.rejects(() => timed.synthesize('x'), /aborted/);
    assert.equal(lines[0].ok, false);
    assert.equal(lines[0].error_code, 'aborted');
  });
});

describe('failure codes', () => {
  test('read the status first, then the abort, then the socket code', () => {
    assert.equal(failureCode(Object.assign(new Error('nope'), { statusCode: 429 })), '429');
    assert.equal(failureCode(Object.assign(new Error('x'), { name: 'AbortError' })), 'aborted');
    assert.equal(failureCode(new Error('the request timed out')), 'timeout');
    assert.equal(failureCode(Object.assign(new Error('x'), { code: 'ECONNRESET' })), 'ECONNRESET');
    assert.equal(failureCode('a string'), 'unknown');
  });
});

describe('engine choice', () => {
  test('is the measured one: arabic into english takes the chat model', () => {
    assert.equal(engineFor('ar', 'en'), 'model');
    assert.equal(engineFor('ar-EG', 'en-US'), 'model');
    assert.equal(engineFor('en', 'ar'), 'local');
    assert.equal(engineFor('ar', 'ar'), 'local');
    assert.equal(engineFor('auto', 'en'), 'model');
  });
});

describe('the file sink', () => {
  test('appends a line per translation to voice-timing.jsonl, with no words in it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'voice-timing-'));
    try {
      const log = createVoiceLogFile(join(directory, 'logs'));
      const translator = withTranslateTiming(
        createTranslator({
          local: line('محلي'),
          chat: line('chat', 'chat-model'),
          supportsLocal: () => true,
        }),
        log,
      );

      await translator.translate({ text: 'الجلسة اتأجلت للخميس', from: 'ar', to: 'en' });
      await translator.translate({ text: 'The meeting moved', from: 'en', to: 'ar' });

      const written = await readFile(join(directory, 'logs', 'voice-timing.jsonl'), 'utf8');
      const rows = written.trim().split('\n');
      assert.equal(rows.length, 2);
      const first = JSON.parse(rows[0]);
      assert.equal(first.event, 'translate');
      assert.equal(first.engine, 'model');
      assert.equal(typeof first.translate_ms, 'number');
      assert.ok(!written.includes('الجلسة'), 'the file must not carry the spoken text');
      assert.ok(!written.includes('The meeting'), 'the file must not carry the spoken text');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('rolls over once at the limit and starts a fresh file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'voice-timing-'));
    try {
      const log = createVoiceLogFile(join(directory, 'logs'), 120);
      log({ event: 'tts', provider: 'local-tts', tts_ms: 10, ok: true });
      log({ event: 'tts', provider: 'local-tts', tts_ms: 20, ok: true });
      log({ event: 'tts', provider: 'local-tts', tts_ms: 30, ok: true });

      const live = await readFile(join(directory, 'logs', 'voice-timing.jsonl'), 'utf8');
      const rolled = await readFile(join(directory, 'logs', 'voice-timing.jsonl.1'), 'utf8');
      assert.ok(live.trim().split('\n').length >= 1);
      assert.ok(rolled.trim().split('\n').length >= 1);
      assert.ok(!existsSync(join(directory, 'logs', 'voice-timing.jsonl.2')), 'one old copy only');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('a write that cannot land never stops the translation', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'voice-timing-'));
    try {
      const blocked = join(directory, 'not-a-directory');
      await writeFile(blocked, 'x');
      const log = createVoiceLogFile(blocked);
      const translator = withTranslateTiming(
        createTranslator({
          local: line('محلي'),
          chat: line('chat'),
          supportsLocal: () => true,
        }),
        log,
      );
      const result = await translator.translate({ text: 'x', from: 'en', to: 'ar' });
      assert.equal(result.text, 'محلي');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

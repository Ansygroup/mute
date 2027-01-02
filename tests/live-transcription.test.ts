import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test, { describe } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import Fastify from 'fastify';
import {
  mountLiveTranscription,
  registerLiveTranscription,
  type LiveTranscriptionSpeech,
} from '../src/server/live-transcription.ts';
import {
  TranscriptEventReader,
  mergeTranscriptText,
  transcriptClock,
  transcriptMarkdown,
  transcriptWindows,
  type TranscriptEvent,
} from '../src/shared/live-transcription.ts';
import { NoSpeechHeardError } from '../src/ports/speech.ts';

const audio = Buffer.from('not really audio').toString('base64');

function speech(lines: string[]): LiveTranscriptionSpeech & { calls: number } {
  const provider = {
    calls: 0,
    transcriptionConfigured: true,
    async transcribe() {
      const next = lines[Math.min(provider.calls, lines.length - 1)] ?? '';
      provider.calls += 1;
      return next;
    },
  };
  return provider;
}

async function serve(provider: LiveTranscriptionSpeech | undefined) {
  const app = Fastify();
  const live = registerLiveTranscription(app, { speech: provider });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  return { app, live, base: `http://127.0.0.1:${port}` };
}

describe('the status the button reads', () => {
  test('live transcription is on only when a provider can transcribe', async () => {
    const ready = await serve(speech(['hello']));
    const bare = await serve(undefined);
    try {
      // Two answers, not one: whether a hold would do anything, and which of the reasons it would
      // not. A build with the consent gate on and a provider behind it says ready.
      assert.deepEqual(await (await fetch(`${ready.base}/api/transcription/status`)).json(), {
        enabled: true,
        voice: 'ready',
      });
      // The same gate on, nothing to transcribe with: on, and unavailable rather than off.
      assert.deepEqual(await (await fetch(`${bare.base}/api/transcription/status`)).json(), {
        enabled: false,
        voice: 'unavailable',
      });
    } finally {
      await ready.app.close();
      await bare.app.close();
    }
  });
});

describe('live transcription windows', () => {
  test('windows overlap by the configured amount and stop at the end', () => {
    assert.deepEqual(transcriptWindows(10_000, 4_000, 1_000), [
      { startMs: 0, endMs: 4_000 },
      { startMs: 3_000, endMs: 7_000 },
      { startMs: 6_000, endMs: 10_000 },
    ]);
    assert.deepEqual(transcriptWindows(0), []);
    assert.throws(() => transcriptWindows(5_000, 1_000, 1_000), /overlapMs/);
  });

  test('an overlapping window contributes only its new words', () => {
    assert.equal(
      mergeTranscriptText(
        'the quarterly numbers look good',
        'numbers look good and the team agrees',
      ),
      'and the team agrees',
    );
    assert.equal(mergeTranscriptText('Hello there.', 'there. We begin'), 'We begin');
    assert.equal(mergeTranscriptText('alpha beta', 'gamma'), 'gamma');
    assert.equal(mergeTranscriptText('', 'first words'), 'first words');
    assert.equal(mergeTranscriptText('same words', 'same words'), '');
  });

  test('the clock is minutes and seconds until an hour passes', () => {
    assert.equal(transcriptClock(0), '00:00');
    assert.equal(transcriptClock(65_000), '01:05');
    assert.equal(transcriptClock(3_725_000), '1:02:05');
  });

  test('markdown carries frontmatter an Obsidian vault can read', () => {
    const markdown = transcriptMarkdown({
      title: 'Weekly sync',
      startedAt: '2026-12-05T10:00:00.000Z',
      endedAt: '2026-12-05T10:20:00.000Z',
      lines: [{ index: 0, startMs: 4_000, endMs: 8_000, text: 'We shipped the read set.' }],
      notes: '- Decided to keep the cap at 20.',
    });
    assert.match(markdown, /^---\ntitle: Weekly sync\nstarted: 2026-12-05T10:00:00\.000Z\n/);
    assert.match(markdown, /source: mute/);
    assert.match(markdown, /## Notes\n\n- Decided to keep the cap at 20\./);
    assert.match(markdown, /- \[00:04\] We shipped the read set\./);
  });
});

describe('live transcription route', () => {
  test('push to talk works with the meeting feature off and does not retain the draft', async () => {
    const app = Fastify();
    let chunks = 0;
    mountLiveTranscription(
      app,
      {
        pushToTalk: true,
        speech: {
          transcriptionConfigured: true,
          async transcribe() {
            if (chunks++ === 0) throw new NoSpeechHeardError();
            return 'Short draft';
          },
        },
      },
      {},
    );
    try {
      const prefix = '/api/transcription/sessions';
      const created = await app.inject({ method: 'POST', url: prefix });
      assert.equal(created.statusCode, 200);
      const path = `${prefix}/${created.json().id}`;
      const first = await app.inject({
        method: 'POST',
        url: `${path}/chunks`,
        payload: { audio, mimeType: 'audio/webm', startMs: 0, endMs: 4000 },
      });
      assert.deepEqual(first.json(), { line: null });
      const last = await app.inject({
        method: 'POST',
        url: `${path}/chunks`,
        payload: { audio, mimeType: 'audio/webm', startMs: 4000, endMs: 5000 },
      });
      assert.equal(last.json().line.text, 'Short draft');
      assert.equal((await app.inject(`${path}/notes.md`)).statusCode, 404);
      assert.equal((await app.inject({ method: 'POST', url: `${path}/stop` })).statusCode, 200);
      assert.equal((await app.inject({ method: 'POST', url: `${path}/stop` })).statusCode, 404);
    } finally {
      await app.close();
    }
  });
  test('a build that cannot hear still answers the one question the voice bar asks', async () => {
    const app = Fastify();
    const mounted = mountLiveTranscription(
      app,
      {
        pushToTalk: false,
        speech: {
          transcriptionConfigured: false,
          async transcribe() {
            return '';
          },
        },
      },
      {},
    );
    try {
      assert.equal(mounted, false);
      const status = await app.inject('/api/transcription/status');
      // An answer, not a 404: the bar reads a missing answer as a build that cannot hear,
      // and it must not have to guess which one it is looking at.
      assert.equal(status.statusCode, 200);
      assert.deepEqual(status.json(), { enabled: false, voice: 'unavailable' });
      // Nothing to send to, so no session is opened for a build that cannot hear.
      assert.equal(
        (await app.inject({ method: 'POST', url: '/api/transcription/sessions' })).statusCode,
        404,
      );
    } finally {
      await app.close();
    }
  });
  test('a session collects lines, merges the overlap and exports markdown', async () => {
    const provider = speech([
      'the quarterly numbers look good',
      'numbers look good and the team agrees',
    ]);
    const { app, base } = await serve(provider);
    try {
      const created = await (
        await fetch(`${base}/api/transcription/sessions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Weekly sync' }),
        })
      ).json();
      assert.ok(created.id);

      const first = await (
        await fetch(`${base}/api/transcription/sessions/${created.id}/chunks`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ audio, mimeType: 'audio/webm', startMs: 0, endMs: 4_000 }),
        })
      ).json();
      assert.equal(first.line.text, 'the quarterly numbers look good');

      const second = await (
        await fetch(`${base}/api/transcription/sessions/${created.id}/chunks`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ audio, mimeType: 'audio/webm', startMs: 3_000, endMs: 7_000 }),
        })
      ).json();
      assert.equal(second.line.text, 'and the team agrees');
      assert.equal(second.line.index, 1);

      const stopped = await (
        await fetch(`${base}/api/transcription/sessions/${created.id}/stop`, { method: 'POST' })
      ).json();
      assert.equal(stopped.lines.length, 2);
      assert.match(stopped.markdown, /- \[00:00\] the quarterly numbers look good/);
      assert.match(stopped.markdown, /- \[00:03\] and the team agrees/);

      const exported = await fetch(`${base}/api/transcription/sessions/${created.id}/notes.md`);
      assert.equal(exported.status, 200);
      assert.match(exported.headers.get('content-type') ?? '', /text\/markdown/);
      assert.match(await exported.text(), /title: Weekly sync/);

      const afterStop = await fetch(`${base}/api/transcription/sessions/${created.id}/chunks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ audio, mimeType: 'audio/webm', startMs: 7_000, endMs: 11_000 }),
      });
      assert.equal(afterStop.status, 409);
    } finally {
      await app.close();
    }
  });

  test('the event stream carries the lines as they are transcribed', async () => {
    const provider = speech(['first line', 'second line']);
    const { app, base } = await serve(provider);
    const controller = new AbortController();
    try {
      const created = await (
        await fetch(`${base}/api/transcription/sessions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        })
      ).json();
      const stream = await fetch(`${base}/api/transcription/sessions/${created.id}/events`, {
        signal: controller.signal,
      });
      assert.equal(stream.status, 200);
      const reader = stream.body!.getReader();
      const events = new TranscriptEventReader();
      const seen: TranscriptEvent[] = [];
      const decoder = new TextDecoder();
      const readOnce = async () => {
        const { value, done } = await Promise.race([
          reader.read(),
          delay(2_000).then(() => ({ value: undefined, done: true })),
        ]);
        if (value) seen.push(...events.push(decoder.decode(value, { stream: true })));
        return done;
      };
      await readOnce();
      await fetch(`${base}/api/transcription/sessions/${created.id}/chunks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ audio, mimeType: 'audio/webm', startMs: 0, endMs: 4_000 }),
      });
      const deadline = Date.now() + 5_000;
      while (!seen.some((event) => event.type === 'line') && Date.now() < deadline)
        await readOnce();
      const line = seen.find((event) => event.type === 'line');
      assert.ok(line);
      assert.equal(line.type === 'line' ? line.line.text : '', 'first line');
    } finally {
      controller.abort();
      await app.close();
    }
  });

  test('an unknown session and a missing speech service are refused', async () => {
    const { app, base } = await serve(undefined);
    try {
      const refused = await fetch(`${base}/api/transcription/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(refused.status, 400);
      assert.match((await refused.json()).message, /speech service/);
    } finally {
      await app.close();
    }

    const configured = await serve(speech(['anything']));
    try {
      const missing = await fetch(`${configured.base}/api/transcription/sessions/nope/notes.md`);
      assert.equal(missing.status, 404);
    } finally {
      await configured.app.close();
    }
  });
});

/*
 * `voice` is a claim about a result, and the answers reach the client as themselves.
 *
 * A build whose recogniser has not arrived is not a build that cannot hear - the control is what
 * asks for the download - and a state nobody could read is its own word rather than a no. The
 * setting `transcriptionConfigured` says "there is a transcriber"; it cannot say "it is here".
 */
test('the status says which of the three it is, and never collapses them', async () => {
  for (const answer of ['needs-model', 'unknown', 'unavailable'] as const) {
    const app = Fastify();
    mountLiveTranscription(
      app,
      {
        pushToTalk: false,
        speech: {
          transcriptionConfigured: true,
          async transcriptionReadiness() {
            return answer;
          },
          async transcribe() {
            return '';
          },
        },
      },
      {},
    );
    try {
      const status = await app.inject('/api/transcription/status');
      assert.equal(status.statusCode, 200);
      assert.deepEqual(status.json(), {
        enabled: answer !== 'unavailable',
        voice: answer,
      });
    } finally {
      await app.close();
    }
  }
});

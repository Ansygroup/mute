import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { NoSpeechHeardError, type TranscriptionReadiness } from '../ports/speech.ts';
import {
  encodeTranscriptEvent,
  liveTranscriptionDefaults,
  mergeTranscriptText,
  transcriptMarkdown,
  type TranscriptEvent,
  type TranscriptLine,
} from '../shared/live-transcription.ts';
import type { Translator } from '../ports/translator.ts';
import { createLiveSession, type LiveDirection, type LiveSession } from './live-session.ts';
import { createTranscriptFeed, type TranscriptFeed } from './live-transcript-feed.ts';
import type { TranslatorMode } from './translator-mode.ts';

export interface LiveTranscriptionSpeech {
  readonly transcriptionConfigured: boolean;
  /**
   * Whether this build can hear, from the engine and the disk rather than from a setting. Absent on
   * a caller that cannot tell the two apart, which keeps the answer it had.
   */
  transcriptionReadiness?(): Promise<TranscriptionReadiness>;
  transcribe(
    audio: { bytes: Uint8Array; mimeType: string; name: string },
    signal?: AbortSignal,
  ): Promise<string>;
}

interface Session {
  id: string;
  title: string;
  startedAt: string;
  endedAt?: string;
  lines: TranscriptLine[];
  viewers: Set<ServerResponse>;
  stopped: boolean;
  controller: AbortController;
  /** The translation chain, present only while the mode is on for this session. */
  feed?: TranscriptFeed;
  live?: LiveSession;
  /** Whose turn it is, so a spoken line says which way it was translated. */
  direction: LiveDirection;
}

const chunkInput = z
  .object({
    audio: z.string().min(1),
    mimeType: z.string().startsWith('audio/'),
    startMs: z.number().int().min(0),
    endMs: z.number().int().min(0),
  })
  .strict();

const sessionInput = z.object({ title: z.string().trim().max(200).optional() }).strict();

const turnInput = z.object({ direction: z.enum(['client', 'owner']) }).strict();

const notFound = () =>
  Object.assign(new Error('That transcription session is not running.'), { statusCode: 404 });

export function liveTranscriptionEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.MUTE_LIVE_TRANSCRIPTION === '1';
}

/**
 * The one question the voice bar asks, answered by every build.
 *
 * It used to be registered only when the push-to-talk routes were, so a build that could
 * not hear answered 404 and the bar had no way to tell "this build has no transcription"
 * from "nothing answered" - and the frame read a missing answer as a build that cannot
 * hear. The answer is the same either way; the difference is that now it is an answer.
 */
export type VoiceInputGate = 'off' | 'setup' | 'on';

/**
 * The owner's one-time choice, read where hearing is decided.
 *
 * Voice input is off until the owner turns it on in voice settings, and setup is
 * not a place that listens: until onboarding is finished the answer is the same
 * as off, whatever the switch says. A read that fails closes the gate rather
 * than opening a microphone on a guess.
 */
export async function voiceInputState(
  read: (() => Promise<VoiceInputGate>) | undefined,
): Promise<VoiceInputGate> {
  if (!read) return 'on';
  try {
    return await read();
  } catch {
    return 'off';
  }
}

export function registerTranscriptionStatus(
  app: FastifyInstance,
  options: {
    speech?: LiveTranscriptionSpeech;
    voiceInput?: () => Promise<VoiceInputGate>;
  },
) {
  app.get('/api/transcription/status', async () => {
    const gate = await voiceInputState(options.voiceInput);
    /*
     * `voice` is a claim about a result, not about a setting.
     *
     * It used to be `transcriptionConfigured`, which is true as soon as the local engine object
     * exists - so a keyless machine whose 160 MB model had never arrived, or whose download had
     * failed, was told it could hear, and the bar invited a hold that could only fail. The three
     * answers now are the ones this build can stand behind: the model is here and answering, the
     * model is not here yet (which is the state that asks for the download, not a failure), or the
     * state could not be read - and that last one is its own word because the other two are answers
     * a screen acts on.
     */
    const readiness: TranscriptionReadiness = options.speech?.transcriptionReadiness
      ? await options.speech.transcriptionReadiness()
      : options.speech?.transcriptionConfigured === true
        ? 'ready'
        : 'unavailable';
    return {
      // The control is on wherever a transcriber exists, including one whose model has not arrived:
      // pressing it is what asks for the download. `unknown` keeps it too, because the bar asks
      // again rather than declaring the build deaf on a disk it could not read.
      enabled: gate === 'on' && readiness !== 'unavailable',
      voice: gate !== 'on' ? gate : readiness,
    };
  });
}

export function mountLiveTranscription(
  app: FastifyInstance,
  options: Parameters<typeof registerLiveTranscription>[1],
  env: Record<string, string | undefined> = process.env,
): boolean {
  const full = liveTranscriptionEnabled(env);
  if (!full && !options.pushToTalk) {
    registerTranscriptionStatus(app, options);
    return false;
  }
  const live = registerLiveTranscription(app, { ...options, pushToTalkOnly: !full });
  app.addHook('preClose', async () => live.stopAll());
  return true;
}

export function registerLiveTranscription(
  app: FastifyInstance,
  options: {
    speech?: LiveTranscriptionSpeech;
    now?: () => Date;
    newId?: () => string;
    maxSessions?: number;
    pushToTalk?: boolean;
    pushToTalkOnly?: boolean;
    /** The owner's voice-input switch and whether setup is finished. Absent means no gate. */
    voiceInput?: () => Promise<VoiceInputGate>;
    /**
     * The live translator mode. Without it nothing is translated and every path below is the
     * one that ran before: the mode is off unless the owner turned it on.
     */
    translation?: {
      translator: Translator;
      /** The stored mode, read once when a session starts. */
      mode: () => Promise<TranslatorMode>;
      /** How long a line waits for the transcriber to stop revising it. */
      settleMs?: number;
      /**
       * Starts whatever the translator needs before its first line, which for the on-device
       * model is a download the owner should not discover mid-sentence.
       */
      warm?: () => Promise<void>;
    };
  },
) {
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => randomUUID());
  const maxSessions = options.maxSessions ?? 4;
  const sessions = new Map<string, Session>();

  const speech = () => {
    const service = options.speech;
    if (!service?.transcriptionConfigured)
      throw Object.assign(
        new Error('Live transcription needs a speech service. Set one up in voice settings.'),
        { statusCode: 400 },
      );
    return service;
  };

  const session = (id: string) => {
    const found = sessions.get(id);
    if (!found) throw notFound();
    return found;
  };

  const broadcast = (target: Session, event: TranscriptEvent) => {
    const payload = encodeTranscriptEvent(event);
    for (const stream of target.viewers) {
      if (stream.destroyed) {
        target.viewers.delete(stream);
        continue;
      }
      stream.write(payload);
    }
  };

  const close = (target: Session) => {
    void target.live?.stop();
    for (const stream of target.viewers) stream.end();
    target.viewers.clear();
    target.controller.abort();
  };

  const evict = () => {
    if (sessions.size < maxSessions) return;
    for (const [id, candidate] of sessions) {
      if (candidate.stopped) {
        sessions.delete(id);
        close(candidate);
        if (sessions.size < maxSessions) return;
      }
    }
  };

  /**
   * Starts the translator for one session, when the owner turned the mode on.
   *
   * The mode is read once, at the start, so turning it off mid-call does not stop a sentence
   * the listener is already waiting for; the session ends the chain when it stops. A stop drops
   * the line still waiting to be spoken, because a stop is a stop and not a wait; the transcript
   * keeps that line's text either way.
   */
  const startTranslation = async (target: Session) => {
    const translation = options.translation;
    if (!translation) return;
    const mode = await translation.mode().catch(() => null);
    if (!mode?.enabled) return;
    void translation.warm?.().catch(() => {});
    if (target.stopped) return;
    const speak = async (text: string, signal?: AbortSignal) => {
      if (signal?.aborted || target.stopped) return;
      broadcast(target, {
        type: 'translation',
        direction: target.direction,
        text,
        lagMs: target.live?.stats().lastLagMs ?? 0,
      });
    };
    target.live = createLiveSession({
      translator: translation.translator,
      speak,
      ownerLanguage: mode.ownerLanguage,
      clientLanguage: mode.clientLanguage,
      onError: (error) => {
        const message = error instanceof Error ? error.message : 'The line was not translated.';
        broadcast(target, { type: 'error', message });
      },
    });
    target.feed = createTranscriptFeed({
      push: (text) => target.live?.push(text),
      settleMs: translation.settleMs,
    });
  };

  // The button reads this. With no provider behind it, a press fails on the first chunk.
  registerTranscriptionStatus(app, options);

  app.post('/api/transcription/sessions', async (request, reply) => {
    if ((await voiceInputState(options.voiceInput)) !== 'on')
      return reply.code(403).send({
        error: 'Voice input is off. Turn it on in Settings, Voice and audio, then try again.',
      });
    speech();
    evict();
    if (options.pushToTalkOnly) {
      const cutoff = now().getTime() - liveTranscriptionDefaults.maxSessionMs;
      for (const [id, candidate] of sessions) {
        if (Date.parse(candidate.startedAt) > cutoff) continue;
        sessions.delete(id);
        close(candidate);
      }
      if (sessions.size >= maxSessions)
        return reply
          .code(429)
          .send({ error: 'Too many recordings are open. Stop one and try again.' });
    }
    const input = sessionInput.parse(request.body ?? {});
    const started = now();
    const created: Session = {
      id: newId(),
      title: input.title ?? `Meeting ${started.toISOString().slice(0, 16).replace('T', ' ')}`,
      startedAt: started.toISOString(),
      lines: [],
      viewers: new Set(),
      stopped: false,
      controller: new AbortController(),
      direction: 'client',
    };
    sessions.set(created.id, created);
    if (!options.pushToTalkOnly) await startTranslation(created);
    return reply.send({
      id: created.id,
      title: created.title,
      startedAt: created.startedAt,
      windowMs: liveTranscriptionDefaults.windowMs,
      overlapMs: liveTranscriptionDefaults.overlapMs,
      maxSessionMs: liveTranscriptionDefaults.maxSessionMs,
    });
  });

  app.post(
    '/api/transcription/sessions/:id/chunks',
    { bodyLimit: liveTranscriptionDefaults.maxChunkBytes * 2 },
    async (request, reply) => {
      const target = session((request.params as { id: string }).id);
      if (target.stopped)
        throw Object.assign(new Error('That transcription session already stopped.'), {
          statusCode: 409,
        });
      const input = chunkInput.parse(request.body ?? {});
      if (input.endMs < input.startMs)
        throw Object.assign(new Error('The chunk end must not come before its start.'), {
          statusCode: 400,
        });
      const bytes = Buffer.from(input.audio, 'base64');
      if (!bytes.length || bytes.length > liveTranscriptionDefaults.maxChunkBytes)
        throw Object.assign(new Error('That audio chunk is empty or too large.'), {
          statusCode: 400,
        });
      const heard = await speech()
        .transcribe(
          { bytes, mimeType: input.mimeType, name: `window-${input.startMs}.webm` },
          target.controller.signal,
        )
        .catch((error) => {
          if (error instanceof NoSpeechHeardError) return '';
          throw error;
        });
      const previous = target.lines.at(-1)?.text ?? '';
      const text = mergeTranscriptText(previous, heard).trim();
      if (!text) return reply.send({ line: null });
      const line: TranscriptLine = {
        index: target.lines.length,
        startMs: input.startMs,
        endMs: input.endMs,
        text,
      };
      target.lines.push(line);
      broadcast(target, { type: 'line', line });
      target.feed?.line(line);
      return reply.send({ line });
    },
  );

  app.post('/api/transcription/sessions/:id/stop', async (request, reply) => {
    const target = session((request.params as { id: string }).id);
    if (!target.stopped) {
      await target.live?.stop();
      target.stopped = true;
      target.endedAt = now().toISOString();
      broadcast(target, { type: 'status', state: 'stopped', at: target.endedAt });
      close(target);
      if (options.pushToTalkOnly) sessions.delete(target.id);
    }
    return reply.send({
      id: target.id,
      title: target.title,
      startedAt: target.startedAt,
      endedAt: target.endedAt,
      lines: target.lines,
      markdown: transcriptMarkdown({
        title: target.title,
        startedAt: target.startedAt,
        endedAt: target.endedAt,
        lines: target.lines,
      }),
    });
  });

  if (!options.pushToTalkOnly) {
    app.get('/api/transcription/sessions/:id/events', async (request, reply) => {
      const target = session((request.params as { id: string }).id);
      reply.hijack();
      const stream = reply.raw;
      stream.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      for (const line of target.lines) stream.write(encodeTranscriptEvent({ type: 'line', line }));
      if (target.stopped) {
        stream.write(
          encodeTranscriptEvent({ type: 'status', state: 'stopped', at: target.endedAt! }),
        );
        stream.end();
        return reply;
      }
      target.viewers.add(stream);
      stream.write(
        encodeTranscriptEvent({ type: 'status', state: 'listening', at: target.startedAt }),
      );
      const heartbeat = setInterval(() => {
        if (!stream.destroyed) stream.write(': listening\n\n');
      }, liveTranscriptionDefaults.heartbeatMs);
      heartbeat.unref();
      stream.on('close', () => {
        clearInterval(heartbeat);
        target.viewers.delete(stream);
      });
      return reply;
    });

    app.post('/api/transcription/sessions/:id/turn', async (request, reply) => {
      const target = session((request.params as { id: string }).id);
      if (target.stopped)
        throw Object.assign(new Error('That transcription session already stopped.'), {
          statusCode: 409,
        });
      const input = turnInput.parse(request.body ?? {});
      target.direction = input.direction;
      await target.live?.turnTo(input.direction);
      return reply.send({ direction: target.direction, stats: target.live?.stats() ?? null });
    });

    app.get('/api/transcription/sessions/:id/notes.md', async (request, reply) => {
      const target = session((request.params as { id: string }).id);
      reply.type('text/markdown; charset=utf-8');
      return reply.send(
        transcriptMarkdown({
          title: target.title,
          startedAt: target.startedAt,
          endedAt: target.endedAt,
          lines: target.lines,
        }),
      );
    });
  }

  return {
    sessions,
    stopAll() {
      for (const target of sessions.values()) {
        if (!target.stopped) {
          target.stopped = true;
          target.endedAt = now().toISOString();
          close(target);
        }
      }
    },
  };
}

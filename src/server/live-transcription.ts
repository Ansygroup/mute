import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  encodeTranscriptEvent,
  liveTranscriptionDefaults,
  mergeTranscriptText,
  transcriptMarkdown,
  type TranscriptEvent,
  type TranscriptLine,
} from '../shared/live-transcription.ts';

export interface LiveTranscriptionSpeech {
  readonly transcriptionConfigured: boolean;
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

const notFound = () =>
  Object.assign(new Error('That transcription session is not running.'), { statusCode: 404 });

export function liveTranscriptionEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.NOD_LIVE_TRANSCRIPTION === '1';
}

export function mountLiveTranscription(
  app: FastifyInstance,
  options: Parameters<typeof registerLiveTranscription>[1],
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!liveTranscriptionEnabled(env)) return false;
  registerLiveTranscription(app, options);
  return true;
}

export function registerLiveTranscription(
  app: FastifyInstance,
  options: {
    speech?: LiveTranscriptionSpeech;
    now?: () => Date;
    newId?: () => string;
    maxSessions?: number;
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

  // The button reads this: with no provider behind it, a session opens and fails the first
  // chunk, so the owner would press a button that can only fail.
  app.get('/api/transcription/status', async () => ({
    enabled: options.speech?.transcriptionConfigured === true,
  }));

  app.post('/api/transcription/sessions', async (request, reply) => {
    speech();
    evict();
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
    };
    sessions.set(created.id, created);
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
      const heard = await speech().transcribe(
        { bytes, mimeType: input.mimeType, name: `window-${input.startMs}.webm` },
        target.controller.signal,
      );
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
      return reply.send({ line });
    },
  );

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

  app.post('/api/transcription/sessions/:id/stop', async (request, reply) => {
    const target = session((request.params as { id: string }).id);
    if (!target.stopped) {
      target.stopped = true;
      target.endedAt = now().toISOString();
      broadcast(target, { type: 'status', state: 'stopped', at: target.endedAt });
      close(target);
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

import type { ServerResponse } from 'node:http';
import { availableParallelism, loadavg } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import type { BrowserViewFrame, Computer } from '../ports/computer.ts';
import {
  encodeLiveEvent,
  encodeLiveMessage,
  liveBrowserDefaults,
  liveFps,
  liveFrameKind,
} from '../shared/browser-live.ts';

export const liveBrowserEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  env.MUTE_LIVE_BROWSER === '1';

const paused = 'Browser observations are paused during credential entry.';

export function registerBrowserLive(
  app: FastifyInstance,
  options: {
    computer?: Partial<Pick<Computer, 'view' | 'activity'>>;
    streams: Set<ServerResponse>;
    current(): Promise<{ threadId: string; browserId: string }>;
    blocked(threadId: string, browserId: string): Promise<boolean>;
    /** Whether this browser is one the owner has work on, for a stream asked for by id. */
    owns?(browserId: string): Promise<boolean>;
    env?: NodeJS.ProcessEnv;
    load?(): number;
  },
) {
  const load = options.load ?? (() => loadavg()[0] / availableParallelism());
  let viewers = 0;
  app.get('/api/browser/live', async (request, reply) => {
    const env = options.env ?? process.env;
    const view = options.computer?.view;
    if (!liveBrowserEnabled(env) || !view)
      return reply.code(404).send({ error: 'The live browser view is off.' });
    if (viewers >= liveBrowserDefaults.maxViewers)
      return reply
        .code(429)
        .send({ error: `Only ${liveBrowserDefaults.maxViewers} live browser views can be open.` });
    const thread = await options.current();
    // A panel asks for its own session's stream, so several machines can be watched at once. An
    // id the owner has no work on is refused rather than falling back to another machine.
    const asked = (request.query as { browserId?: string } | undefined)?.browserId;
    const { threadId } = thread;
    const browserId = asked ?? thread.browserId;
    if (asked && options.owns && !(await options.owns(asked).catch(() => false)))
      return reply.code(404).send({ error: 'That machine is not running this work.' });
    if (await options.blocked(threadId, browserId)) return reply.code(423).send({ error: paused });
    const controller = new AbortController();
    const { signal } = controller;
    reply.raw.on('close', () => controller.abort());
    viewers += 1;
    let counted = true;
    const release = () => {
      if (counted) viewers -= 1;
      counted = false;
    };
    const fps = liveFps(env.MUTE_LIVE_BROWSER_FPS);
    const frames = view(browserId, signal, { maskPasswords: true, maxFps: fps })[
      Symbol.asyncIterator
    ]();
    let first: IteratorResult<BrowserViewFrame>;
    const opening = setTimeout(() => controller.abort(), 10_000);
    try {
      first = await frames.next();
    } catch (error) {
      release();
      controller.abort();
      return reply.code(409).send({
        error: error instanceof Error ? error.message : "Mute's browser is not showing a page.",
      });
    } finally {
      clearTimeout(opening);
    }
    if (first.done || signal.aborted) {
      release();
      controller.abort();
      return reply.code(409).send({ error: 'The live browser view did not start. Try again.' });
    }
    if (await options.blocked(threadId, browserId)) {
      release();
      controller.abort();
      return reply.code(423).send({ error: paused });
    }
    reply.hijack();
    const raw = reply.raw;
    options.streams.add(raw);
    raw.on('close', () => options.streams.delete(raw));
    raw.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Accel-Buffering': 'no',
    });
    const write = async (chunk: Uint8Array) => {
      if (signal.aborted) return;
      if (!raw.write(chunk))
        await new Promise((resolve) => {
          raw.once('drain', resolve);
          raw.once('close', resolve);
        });
    };
    const stop = async (reason: 'credentials' | 'closed' | 'busy') => {
      if (signal.aborted) return;
      raw.write(encodeLiveEvent({ type: 'paused', reason, at: Date.now() }));
      controller.abort();
    };
    let busy = 0;
    let wrote = Date.now();
    const check = setInterval(
      () =>
        void (async () => {
          busy = load() > liveBrowserDefaults.busyLoad ? busy + 1 : 0;
          if (busy >= liveBrowserDefaults.busySamples) return stop('busy');
          if (Date.now() - wrote >= liveBrowserDefaults.heartbeatMs && raw.writableLength === 0) {
            wrote = Date.now();
            raw.write(encodeLiveEvent({ type: 'alive', at: wrote }));
          }
          const now = await options.current().catch(() => undefined);
          if (!now || now.threadId !== threadId) return stop('closed');
          // A stream asked for by id stays open while the owner still has that session; one that
          // follows the thread closes when the thread moves to another machine.
          const still =
            asked && options.owns
              ? await options.owns(asked).catch(() => false)
              : now.browserId === browserId;
          if (!still) return stop('closed');
          if (await options.blocked(threadId, browserId).catch(() => true))
            return stop('credentials');
        })(),
      1000,
    );
    const activity = options.computer?.activity?.(browserId, signal);
    void (async () => {
      if (!activity) return;
      for await (const event of activity) await write(encodeLiveEvent(event));
    })().catch(() => {});
    const interval = 1000 / fps;
    try {
      let next: IteratorResult<BrowserViewFrame> = first;
      while (!next.done && !signal.aborted) {
        const sent = Date.now();
        if (raw.writableLength === 0) {
          wrote = sent;
          await write(encodeLiveMessage(liveFrameKind, next.value.image));
        }
        const wait = sent + interval - Date.now();
        if (wait > 0) await delay(wait, undefined, { signal }).catch(() => {});
        if (signal.aborted) break;
        next = await frames.next();
      }
    } catch {
      controller.abort();
    } finally {
      clearInterval(check);
      release();
      controller.abort();
      void frames.return?.(undefined).catch(() => {});
      raw.end();
    }
  });
}

import './native-browser-env.ts';
import assert from 'node:assert/strict';
import { BrowserActionError } from '../src/ports/computer.ts';
import {
  browserRestartStats,
  recordBrowserRestart,
  resetBrowserRestartStats,
} from '../src/providers/agent-browser/restarts.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test, { describe } from 'node:test';
import Fastify from 'fastify';
import { registerBrowserLive } from '../src/server/browser-live.ts';
import { createAgentBrowserComputer } from '../src/providers/agent-browser/index.ts';
import { createLiveActivity } from '../src/providers/agent-browser/live-activity.ts';
import { pacedFrames } from '../src/providers/agent-browser/live-pacing.ts';
import { liveBrowserEvent } from '../src/providers/container-browser/protocol.ts';
import {
  LiveMessageReader,
  encodeLiveEvent,
  encodeLiveMessage,
  liveEventFromAction,
  liveEventKind,
  liveBrowserDefaults,
  liveFrameKind,
  livePacing,
  type LiveBrowserEvent,
} from '../src/shared/browser-live.ts';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

async function serve(options: {
  env?: NodeJS.ProcessEnv;
  blocked?: () => boolean;
  current?: () => { threadId: string; browserId: string };
  load?: () => number;
}) {
  const app = Fastify();
  const streams = new Set<ServerResponse>();
  const views: { maskPasswords?: boolean }[] = [];
  const live = createLiveActivity();
  registerBrowserLive(app, {
    streams,
    env: options.env ?? { MUTE_LIVE_BROWSER: '1' },
    current: async () => options.current?.() ?? { threadId: 'thread', browserId: 'browser' },
    blocked: async () => options.blocked?.() ?? false,
    load: options.load ?? (() => 0),
    computer: {
      async *view(_id, signal, viewOptions = {}) {
        views.push(viewOptions);
        while (!signal.aborted) {
          yield { image: jpeg };
          await delay(20);
        }
      },
      activity: (id, signal) => live.subscribe(id, signal),
    },
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/browser/live`;
  return { app, url, views, live, streams };
}

async function readUntil(
  response: Response,
  done: (messages: { kind: number; payload: Uint8Array }[]) => boolean,
) {
  const reader = response.body!.getReader();
  const messages: { kind: number; payload: Uint8Array }[] = [];
  const parser = new LiveMessageReader();
  for (;;) {
    const { value, done: ended } = await reader.read();
    if (ended) return { messages, ended: true };
    messages.push(...parser.push(value));
    if (done(messages)) {
      await reader.cancel();
      return { messages, ended: false };
    }
  }
}

const events = (messages: { kind: number; payload: Uint8Array }[]) =>
  messages
    .filter((message) => message.kind === liveEventKind)
    .map((message) => JSON.parse(Buffer.from(message.payload).toString()) as LiveBrowserEvent);

describe('live browser view', () => {
  test('stays off unless MUTE_LIVE_BROWSER is 1', async () => {
    const { app, url, views } = await serve({ env: {} });
    try {
      assert.equal((await fetch(url)).status, 404);
      assert.equal(views.length, 0);
    } finally {
      await app.close();
    }
  });

  test('refuses to open during credential entry', async () => {
    const { app, url, views } = await serve({ blocked: () => true });
    try {
      assert.equal((await fetch(url)).status, 423);
      assert.equal(views.length, 0);
    } finally {
      await app.close();
    }
  });

  test('always asks the browser to mask password fields', async () => {
    const { app, url, views } = await serve({});
    try {
      const response = await fetch(url);
      assert.equal(response.status, 200);
      await readUntil(response, (messages) => messages.some((m) => m.kind === liveFrameKind));
      assert.deepEqual(
        views.map((view) => view.maskPasswords),
        [true],
      );
    } finally {
      await app.close();
    }
  });

  test('stops the stream when credential entry opens', async () => {
    let blocked = false;
    const { app, url } = await serve({ blocked: () => blocked });
    try {
      const response = await fetch(url);
      setTimeout(() => (blocked = true), 50);
      const { messages, ended } = await readUntil(response, () => false);
      assert.equal(ended, true);
      assert.deepEqual(
        events(messages).map((event) => event.type === 'paused' && event.reason),
        ['credentials'],
      );
    } finally {
      await app.close();
    }
  });

  test('stops the stream when the active thread changes', async () => {
    let threadId = 'thread';
    const { app, url } = await serve({ current: () => ({ threadId, browserId: 'browser' }) });
    try {
      const response = await fetch(url);
      setTimeout(() => (threadId = 'other'), 50);
      const { messages, ended } = await readUntil(response, () => false);
      assert.equal(ended, true);
      assert.equal(events(messages).at(-1)?.type, 'paused');
    } finally {
      await app.close();
    }
  });

  test('limits concurrent viewers', async () => {
    const { app, url } = await serve({});
    const open: Response[] = [];
    try {
      for (let index = 0; index < 3; index += 1) {
        const response = await fetch(url);
        assert.equal(response.status, 200);
        open.push(response);
      }
      assert.equal((await fetch(url)).status, 429);
    } finally {
      await Promise.all(open.map((response) => response.body?.cancel()));
      await app.close();
    }
  });

  test('forwards action events without typed text', async () => {
    const { app, url, live } = await serve({});
    try {
      const response = await fetch(url);
      const reading = readUntil(response, (messages) => events(messages).length >= 2);
      while (!live.watching('browser')) await delay(5);
      live.publish(
        'browser',
        liveEventFromAction({ action: 'type', text: 'hunter2', selector: '#pw' } as never, [
          { x: 0.5, y: 0.5 },
        ])!,
      );
      live.publish('browser', liveEventFromAction({ action: 'press', key: 'q' }, undefined)!);
      const { messages } = await reading;
      const sent = Buffer.concat(messages.map((message) => message.payload)).toString('latin1');
      assert.equal(sent.includes('hunter2'), false);
      assert.deepEqual(
        events(messages).map((event) => event.type),
        ['typing', 'key'],
      );
      assert.equal(
        events(messages).some((event) => event.type === 'key' && event.key),
        false,
      );
    } finally {
      await app.close();
    }
  });
});

test('the live stream parser reads frames split across chunks', () => {
  const event = { type: 'navigate', at: 1 } as const;
  const bytes = Buffer.concat([encodeLiveMessage(liveFrameKind, jpeg), encodeLiveEvent(event)]);
  const reader = new LiveMessageReader();
  const messages = [...bytes].flatMap((byte) => reader.push(Uint8Array.of(byte)));
  assert.deepEqual(
    messages.map((message) => message.kind),
    [liveFrameKind, liveEventKind],
  );
  assert.deepEqual(Buffer.from(messages[0].payload), jpeg);
  assert.equal(
    liveBrowserEvent.safeParse(JSON.parse(Buffer.from(messages[1].payload).toString())).success,
    true,
  );
});

test('the bridge rejects live events that carry text', () => {
  assert.equal(
    liveBrowserEvent.safeParse({ type: 'typing', at: 1, text: 'hunter2' }).success,
    false,
  );
  assert.equal(liveBrowserEvent.safeParse({ type: 'key', key: 'hunter 2', at: 1 }).success, false);
});

test('falls back to snapshots when the machine stays busy', async () => {
  const { app, url } = await serve({ load: () => 2 });
  try {
    const { messages, ended } = await readUntil(await fetch(url), () => false);
    assert.equal(ended, true);
    assert.deepEqual(
      events(messages).map((event) => event.type === 'paused' && event.reason),
      ['busy'],
    );
  } finally {
    await app.close();
  }
});

test('keeps the stream closed between probes until the agent acts', async () => {
  const opened: number[] = [];
  let image = 'a';
  const activity = createLiveActivity();
  const controller = new AbortController();
  const connect = () => {
    const listeners: Record<string, ((event: { data: unknown }) => void)[]> = {};
    let seq = 0;
    const socket = {
      readyState: 1,
      send() {},
      close() {
        socket.readyState = 3;
        clearInterval(timer);
      },
      addEventListener(type: string, listener: (event: { data: unknown }) => void) {
        (listeners[type] ??= []).push(listener);
      },
    };
    const frame = () => ({
      data: JSON.stringify({
        type: 'frame',
        seq: ++seq,
        data: image,
        metadata: { deviceWidth: 960, deviceHeight: 540, pageScaleFactor: 1 },
      }),
    });
    const timer = setInterval(() => listeners.message?.forEach((l) => l(frame())), 5);
    opened.push(Date.now());
    return socket;
  };
  const pacing = { activeMs: 60, changingMs: 20, staticMs: 30, idleMs: 80, idleAfterMs: 100 };
  const seen: string[] = [];
  const run = (async () => {
    for await (const { frame } of pacedFrames({
      connect,
      signal: controller.signal,
      adaptive: true,
      activity: activity.subscribe('t', controller.signal),
      parse: (message) => message as never,
      pacing,
    }))
      seen.push(frame.data);
  })();
  await delay(400);
  const idleOpens = opened.length;
  const streamed = seen.length;
  image = 'b';
  activity.publish('t', { type: 'click', points: [{ x: 0.5, y: 0.5 }], at: Date.now() });
  await delay(50);
  controller.abort();
  await run;
  assert.ok(idleOpens < 12, `opened ${idleOpens} times while the page was still`);
  assert.ok(seen.length - streamed >= 4, 'streams continuously after the agent acts');
  assert.ok(seen.filter((data) => data === 'a').length <= 20);
});

function jpegSize(image: Buffer) {
  assert.equal(image.readUInt16BE(0), 0xffd8, 'frame is a JPEG');
  let offset = 2;
  while (offset + 9 < image.length) {
    const marker = image.readUInt16BE(offset);
    const length = image.readUInt16BE(offset + 2);
    if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker))
      return { width: image.readUInt16BE(offset + 7), height: image.readUInt16BE(offset + 5) };
    offset += 2 + length;
  }
  throw new Error('JPEG frame has no size header.');
}

const typicalPage = `<!doctype html><meta charset="utf-8"><title>Typical page</title>
<style>body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#202122}header{background:linear-gradient(90deg,#36c,#6a3);color:#fff;padding:24px 48px}main{display:grid;grid-template-columns:240px 1fr;gap:32px;padding:24px 48px}nav a{display:block;color:#36c;padding:4px 0}figure{margin:0 0 16px;height:180px;background:repeating-linear-gradient(45deg,#eaecf0 0 12px,#c8ccd1 12px 24px)}#clock{font-weight:700}</style>
<header><h1>Typical article page</h1><p>Updated <span id="clock">0</span></p></header>
<main><nav>${Array.from({ length: 18 }, (_, i) => `<a href="#s${i}">Section ${i + 1}</a>`).join('')}</nav>
<article><figure></figure>${Array.from({ length: 14 }, (_, i) => `<h2 id="s${i}">Section ${i + 1}</h2><p>${'The quick brown fox jumps over the lazy dog while the agent reads this paragraph. '.repeat(5)}</p>`).join('')}</article></main>
<script>let n=0;setInterval(()=>{document.getElementById('clock').textContent=String(++n)},250)</script>`;

test(
  'live view frames stay at most 960 px wide and well under 100 KB on a typical page',
  { skip: process.env.MUTE_TEST_NATIVE_DOWNLOAD !== 'true', timeout: 90_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mute-live-size-'));
    const server = createHttpServer((_request, response) => {
      response.setHeader('content-type', 'text/html');
      response.end(typicalPage);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    const computer = createAgentBrowserComputer({
      dataRoot: directory,
      browserExecutable: process.env.MUTE_TEST_BROWSER_EXECUTABLE,
      privateNetwork: true,
      headless: true,
      viewport: { width: 1356, height: 900 },
    });
    const controller = new AbortController();
    try {
      // A restart is the browser repairing itself, and the open it interrupted is worth one more
      // Try: measured 2026-12-10 on main, this open failed with `browser_restarted` and the detail
      // "Resource temporarily unavailable (os error 11)" while the same commit passed on its PR.
      const open = () =>
        computer.act('live-size', {
          action: 'open',
          url: `http://127.0.0.1:${address.port}/`,
        });
      await open().catch((error: unknown) => {
        if (error instanceof BrowserActionError && error.code === 'browser_restarted')
          return open();
        throw error;
      });
      const started = Date.now();
      setTimeout(() => controller.abort(), 10_000).unref();
      const streamed: Buffer[] = [];
      const probed: Buffer[] = [];
      for await (const frame of computer.view!('live-size', controller.signal, {
        maskPasswords: true,
        maxFps: 15,
      })) {
        (Date.now() - started < livePacing.activeMs ? streamed : probed).push(frame.image);
        if (probed.length >= 3) break;
      }
      for (const [kind, frames] of [
        ['streamed', streamed],
        ['probe', probed],
      ] as const)
        for (const image of frames) {
          const { width } = jpegSize(image);
          assert.ok(width <= liveBrowserDefaults.maxWidth, `${kind} frame is ${width} px wide`);
          assert.ok(image.length < 100 * 1024, `${kind} frame is ${image.length} bytes`);
        }
      assert.ok(streamed.length > 0, 'streamed frames arrived');
      assert.ok(probed.length > 0, 'single-frame probes arrived');
    } finally {
      controller.abort();
      await computer.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test('a browser restart is counted, so a retry cannot hide a browser that keeps dying', () => {
  resetBrowserRestartStats();
  recordBrowserRestart('about:blank');
  recordBrowserRestart('about:blank');
  recordBrowserRestart('navigate');
  assert.deepEqual(browserRestartStats(), { 'about:blank': 2, navigate: 1 });
  resetBrowserRestartStats();
  assert.deepEqual(browserRestartStats(), {});
});

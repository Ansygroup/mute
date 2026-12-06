import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import Fastify from 'fastify';
import { registerBrowserNeko } from '../src/server/browser-neko.ts';

const paused = 'Browser observations are paused during credential entry.';
const taken = 'Another viewer is in control of the browser.';

async function serve(options: {
  env?: NodeJS.ProcessEnv;
  blocked?: () => boolean;
  now?: () => number;
}) {
  const app = Fastify();
  registerBrowserNeko(app, {
    env: options.env ?? { MUTE_NEKO_URL: 'https://neko.example/' },
    current: async () => ({ threadId: 'thread', browserId: 'browser' }),
    blocked: async () => options.blocked?.() ?? false,
    now: options.now,
    sweepMs: 20,
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/browser/neko`;
  return { app, base };
}

const control = (base: string, viewer: string, method = 'POST') =>
  fetch(`${base}/control`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ viewer }),
  });

test('neko: stays off until MUTE_NEKO_URL is set', async () => {
  const { app, base } = await serve({ env: {} });
  try {
    assert.equal((await fetch(base)).status, 404);
    assert.equal((await control(base, 'owner')).status, 404);
  } finally {
    await app.close();
  }
});

test('neko: a viewer gets no room while a fill is open', async () => {
  const { app, base } = await serve({ blocked: () => true });
  try {
    const response = await fetch(base);
    assert.equal(response.status, 423);
    assert.equal((await response.json()).error, paused);
  } finally {
    await app.close();
  }
});

test('neko: a second viewer cannot drive while the first holds control', async () => {
  const { app, base } = await serve({});
  try {
    const first = await control(base, 'first');
    assert.equal(first.status, 200);
    assert.equal((await first.json()).room, 'mute-browser');

    const second = await control(base, 'second');
    assert.equal(second.status, 409);
    assert.equal((await second.json()).error, taken);

    const state = await (await fetch(base)).json();
    assert.equal(state.control, 'first');

    assert.equal((await control(base, 'first', 'DELETE')).status, 204);
    assert.equal((await control(base, 'second')).status, 200);
    assert.equal((await (await fetch(base)).json()).control, 'second');
  } finally {
    await app.close();
  }
});

test('neko: opening a fill revokes control and closes the room', async () => {
  let blocked = false;
  const { app, base } = await serve({ blocked: () => blocked });
  try {
    assert.equal((await control(base, 'owner')).status, 200);
    assert.equal((await (await fetch(base)).json()).control, 'owner');

    blocked = true;
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal((await fetch(base)).status, 423);
    assert.equal((await control(base, 'owner')).status, 423);

    blocked = false;
    assert.equal((await (await fetch(base)).json()).control, null);
  } finally {
    await app.close();
  }
});

test('neko: control lapses when the viewer stops renewing it', async () => {
  let clock = 1_000;
  const { app, base } = await serve({ now: () => clock });
  try {
    assert.equal((await control(base, 'owner')).status, 200);
    clock += 29_000;
    assert.equal((await (await fetch(base)).json()).control, 'owner');
    clock += 2_000;
    assert.equal((await (await fetch(base)).json()).control, null);
    assert.equal((await control(base, 'second')).status, 200);
  } finally {
    await app.close();
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { registerLocalAccess } from '../src/server/access.ts';

/*
 * The desktop window opens a stream, and a stream cannot set a header. It takes the access cookie
 * once instead, from a request that proves the desktop token by header first. These tests pin that
 * exchange and pin that the cookie is the only other way in: a request with neither is refused.
 */
const port = 4399;
const token = 'A'.repeat(43);
const host = `127.0.0.1:${port}`;
const cookieName = `mute-access-${port}`;

function desktopApp() {
  const app = Fastify();
  registerLocalAccess(app, port, { key: token, desktop: true, csp: false });
  app.get('/api/events', async () => ({ ok: true }));
  app.get('/api/threads', async () => ({ ok: true }));
  return app;
}

test('the desktop token buys the access cookie', async () => {
  const app = desktopApp();
  const response = await app.inject({
    method: 'POST',
    url: '/api/access',
    headers: { host, 'x-mute-desktop-token': token, 'content-type': 'application/json' },
    payload: {},
  });
  assert.equal(response.statusCode, 204);
  const line = String(response.headers['set-cookie']);
  assert.match(line, new RegExp(`^${cookieName}=A{43};`));
  assert.match(line, /HttpOnly/);
  assert.match(line, /SameSite=Strict/);
  await app.close();
});

test('the cookie is not handed out to a request that has not proven the desktop token', async () => {
  const app = desktopApp();
  const response = await app.inject({
    method: 'POST',
    url: '/api/access',
    headers: { host, 'content-type': 'application/json' },
    payload: {},
  });
  assert.equal(response.statusCode, 401);
  assert.equal(response.headers['set-cookie'], undefined);
  await app.close();
});

test('without the header or the cookie, no route answers', async () => {
  const app = desktopApp();
  for (const url of ['/api/events', '/api/threads']) {
    const response = await app.inject({ method: 'GET', url, headers: { host } });
    assert.equal(response.statusCode, 401, url);
  }
  await app.close();
});

test('the cookie opens the stream route, and a wrong cookie opens nothing', async () => {
  const app = desktopApp();
  const response = await app.inject({
    method: 'GET',
    url: '/api/events',
    headers: { host, cookie: `${cookieName}=${token}` },
  });
  assert.equal(response.statusCode, 200);
  const wrong = await app.inject({
    method: 'GET',
    url: '/api/events',
    headers: { host, cookie: `${cookieName}=${'B'.repeat(43)}` },
  });
  assert.equal(wrong.statusCode, 401);
  await app.close();
});

test('a pre-detach access cookie still opens the stream', async () => {
  const app = desktopApp();
  const response = await app.inject({
    method: 'GET',
    url: '/api/events',
    headers: { host, cookie: `nod-access-${port}=${token}` },
  });
  assert.equal(response.statusCode, 200);
  await app.close();
});

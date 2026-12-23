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
const cookieName = `nod-access-${port}`;

function desktopApp() {
  const app = Fastify();
  registerLocalAccess(app, port, { key: token, desktop: true, csp: false });
  app.get('/api/events', async () => ({ ok: true }));
  app.get('/api/threads', async () => ({ ok: true }));
  return app;
}

type InjectOptions = Parameters<ReturnType<typeof desktopApp>['inject']>[0];

const inject = (app: ReturnType<typeof desktopApp>, options: InjectOptions) =>
  app.inject({ ...options, headers: { host, ...options.headers } });

test('the desktop token buys the access cookie', async () => {
  const app = desktopApp();
  const response = await inject(app, {
    method: 'POST',
    url: '/api/access',
    headers: { 'x-mute-desktop-token': token, 'content-type': 'application/json' },
    payload: {},
  });
  assert.equal(response.statusCode, 204);
  const header = response.headers['set-cookie'];
  const line = Array.isArray(header) ? header[0] : header;
  assert.match(String(line), new RegExp(`^${cookieName}=A{43};`));
  assert.match(String(line), /HttpOnly/);
  assert.match(String(line), /SameSite=Strict/);
  await app.close();
});

test('the cookie is not handed out to a request that has not proven the desktop token', async () => {
  const app = desktopApp();
  const response = await inject(app, {
    method: 'POST',
    url: '/api/access',
    headers: { 'content-type': 'application/json' },
    payload: {},
  });
  assert.equal(response.statusCode, 401);
  assert.equal(response.headers['set-cookie'], undefined);
  await app.close();
});

test('without the header or the cookie, no route answers', async () => {
  const app = desktopApp();
  for (const url of ['/api/events', '/api/threads']) {
    const response = await inject(app, { method: 'GET', url });
    assert.equal(response.statusCode, 401, url);
  }
  await app.close();
});

test('the cookie opens the stream route, and a wrong cookie opens nothing', async () => {
  const app = desktopApp();
  const response = await inject(app, {
    method: 'GET',
    url: '/api/events',
    headers: { cookie: `${cookieName}=${token}` },
  });
  assert.equal(response.statusCode, 200);
  const wrong = await inject(app, {
    method: 'GET',
    url: '/api/events',
    headers: { cookie: `${cookieName}=${'B'.repeat(43)}` },
  });
  assert.equal(wrong.statusCode, 401);
  await app.close();
});

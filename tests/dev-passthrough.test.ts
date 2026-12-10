import assert from 'node:assert/strict';
import test from 'node:test';
import middie from '@fastify/middie';
import Fastify from 'fastify';
import { reachesApp } from '../src/server/dev-passthrough.ts';

test('the app keeps /v1 for itself and leaves the page to the bundler', () => {
  assert.equal(reachesApp('/v1/free-tier/chat/completions'), true);
  assert.equal(reachesApp('/v1/free-tier/models'), true);
  assert.equal(reachesApp('/api/messages'), true);
  assert.equal(reachesApp('/api/v1/messages'), true);
  assert.equal(reachesApp('/v1x/anything'), false);
  assert.equal(reachesApp('/assets/app.js'), false);
  assert.equal(reachesApp('/'), false);
  assert.equal(reachesApp(undefined), false);
});

test('a post under /v1/ reaches the app instead of the dev bundler', async () => {
  const app = Fastify();
  app.post('/v1/free-tier/chat/completions', async () => ({
    choices: [{ message: { content: 'answered by the app' } }],
  }));
  app.get('/v1/free-tier/models', async () => ({ object: 'list', data: [] }));
  await app.register(middie);
  // The bundler answers a page with its own HTML and a request it cannot serve with nothing,
  // Which is what the app used to receive on this path.
  app.use((request, response, next) => {
    if (reachesApp(request.url)) return next();
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.statusCode = 404;
      return response.end();
    }
    response.statusCode = 200;
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><html><body>the bundler page</body></html>');
  });

  const post = await app.inject({
    method: 'POST',
    url: '/v1/free-tier/chat/completions',
    payload: { model: 'free-tier', messages: [] },
  });
  assert.equal(post.statusCode, 200);
  assert.match(String(post.headers['content-type']), /application\/json/);
  assert.equal(post.json().choices[0].message.content, 'answered by the app');

  const list = await app.inject({ method: 'GET', url: '/v1/free-tier/models' });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().object, 'list');

  const page = await app.inject({ method: 'GET', url: '/some-page' });
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /the bundler page/);
});

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  serveSetupRequest,
  setupFileFor,
  setupFiles,
  setupHeaders,
  setupNonce,
  setupPrefix,
} from '../main/setup-server.mjs';

/*
 * The server is a file-read primitive reachable by any local process, so the tests are about what it
 * will not serve: a path without the launch's prefix, a name that is not on the allowlist, and a
 * traversal dressed as one of those. The policy headers are asserted too, because the page loses
 * them silently if this server forgets them.
 */
const nonce = setupNonce(Buffer.from('0123456789abcdef', 'hex'));
const prefix = setupPrefix(nonce);

function documentRoot() {
  const root = mkdtempSync(join(tmpdir(), 'setup-server-'));
  for (const file of setupFiles) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), `the ${file}`);
  }
  writeFileSync(join(root, 'secret.txt'), 'not for the page');
  return root;
}

test('the document is served under this launch prefix, with the policy headers', async () => {
  const root = documentRoot();
  const answer = await serveSetupRequest({
    root,
    nonce,
    method: 'GET',
    pathname: `${prefix}index.html`,
  });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.toString(), 'the index.html');
  assert.match(answer.headers['Content-Security-Policy'], /default-src 'none'/);
  assert.equal(answer.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(answer.headers['Content-Type'], 'text/html; charset=utf-8');
});

test('a path without the prefix is a miss, whatever it names', async () => {
  const root = documentRoot();
  for (const pathname of ['/index.html', '/index.html', `${prefix}secret.txt`])
    assert.equal(
      (await serveSetupRequest({ root, nonce, method: 'GET', pathname })).status,
      404,
      pathname,
    );
});

test('a traversal cannot pass as an allowlisted name', () => {
  assert.equal(setupFileFor({ pathname: `${prefix}../secret.txt`, nonce }), null);
  assert.equal(setupFileFor({ pathname: `${prefix}mute/../../secret.txt`, nonce }), null);
  assert.equal(setupFileFor({ pathname: `${prefix}mute/ground.png`, nonce }), 'mute/ground.png');
  assert.equal(setupFileFor({ pathname: `${prefix}mute/other.png`, nonce }), null);
});

test('another launch prefix does not open this one', async () => {
  const root = documentRoot();
  const other = setupPrefix(setupNonce(Buffer.from('fedcba9876543210', 'hex')));
  assert.equal(
    (await serveSetupRequest({ root, nonce, method: 'GET', pathname: `${other}index.html` }))
      .status,
    404,
  );
});

test('only GET and HEAD are answered', async () => {
  const root = documentRoot();
  for (const method of ['POST', 'PUT', 'DELETE'])
    assert.equal(
      (await serveSetupRequest({ root, nonce, method, pathname: `${prefix}index.html` })).status,
      405,
      method,
    );
  const head = await serveSetupRequest({
    root,
    nonce,
    method: 'HEAD',
    pathname: `${prefix}index.html`,
  });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
});

test('a file that cannot be read is a miss, not a server fault', async () => {
  const root = documentRoot();
  const answer = await serveSetupRequest({
    root: join(root, 'no-such-root'),
    nonce,
    method: 'GET',
    pathname: `${prefix}index.html`,
  });
  assert.equal(answer.status, 404);
});

test('the refusals carry the policy too, so no page inherits a looser one', () => {
  assert.equal(setupHeaders(null)['X-Content-Type-Options'], 'nosniff');
  assert.match(setupHeaders(null)['Content-Security-Policy'], /default-src 'none'/);
  assert.equal(setupHeaders(null)['Content-Type'], undefined);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ServerAccess } from '../src/web/components/server-access.tsx';

// Screen 1 of the first-run report: someone who opens the bare address has no token and the
// Screen did not say where one comes from. This pins the sentence that says it, and pins that
// The screen never prints a secret of its own.
const html = renderToStaticMarkup(createElement(ServerAccess, { onConnected: async () => true }));

test('the token screen says where the token comes from', () => {
  assert.match(html, /Enter your server[^<]*token to open your assistant/);
  assert.match(html, /printed this token when the server started/i);
  assert.match(html, /access link/i);
  assert.match(html, /Restart Mute to print that link again/i);
  assert.match(html, /Troubleshooting/i);
});

test('the token screen never shows a token of its own', () => {
  assert.doesNotMatch(html, /#access=/);
  assert.doesNotMatch(html, /[A-Za-z0-9_-]{32,}/);
});

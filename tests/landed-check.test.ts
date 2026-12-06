import assert from 'node:assert/strict';
import test from 'node:test';
import { landedNotice } from '../src/runtime/landed-check.ts';

test('an open that stays on the page asked for gives no notice', () => {
  for (const [asked, landed] of [
    ['http://github.com/', 'https://github.com/'],
    ['https://wikipedia.org/', 'https://www.wikipedia.org/'],
    ['https://example.com/?a=1#x', 'https://example.com/?a=1#x'],
    ['http://www.python.org/downloads', 'https://www.python.org/downloads/'],
    ['http://blogger.com/', 'https://www.blogger.com/about/?bpli=1'],
  ] as const)
    assert.equal(landedNotice('open', asked, landed), '', asked);
});

test('an open that ends on another host is reported as REDIRECTED with both addresses', () => {
  const notice = landedNotice('open', 'http://bit.ly/', 'https://bitly.com/');
  assert.match(
    notice,
    /^REDIRECTED: asked for http:\/\/bit\.ly\/, the browser is on https:\/\/bitly\.com\//,
  );
});

test('an open sent to a sign-in or challenge page is reported', () => {
  assert.match(
    landedNotice(
      'open',
      'https://github.com/settings/profile',
      'https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Fsettings%2Fprofile',
    ),
    /^REDIRECTED/,
  );
  assert.equal(
    landedNotice('open', 'https://github.com/login', 'https://github.com/login?x=1'),
    '',
  );
});

test('an open sent to the home page from a deep page is reported', () => {
  assert.match(
    landedNotice('open', 'https://shop.example/items/42', 'https://shop.example/'),
    /^REDIRECTED/,
  );
});

test('other actions and unreadable addresses are never flagged', () => {
  assert.equal(landedNotice('click', 'https://a.example/', 'https://b.example/'), '');
  assert.equal(landedNotice('open', undefined, 'https://b.example/'), '');
  assert.equal(landedNotice('open', 'not a url', 'https://b.example/'), '');
});

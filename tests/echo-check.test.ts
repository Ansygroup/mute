import assert from 'node:assert/strict';
import test from 'node:test';
import { echoMismatch, withEchoCheck } from '../src/server/echo-check.ts';

test('a success whose returned state contradicts the request is reported (the revert to draft case)', () => {
  const answer = {
    successful: true,
    data: { post: { id: '7', status: 'published', title: 'Hi' } },
  };
  const notice = echoMismatch({ status: 'draft', title: 'Hi' }, answer);
  assert.match(notice!, /^NOT VERIFIED: /);
  assert.match(notice!, /status: asked "draft", the app returned "published"/);
  assert.doesNotMatch(notice!, /title/);
});

test('each kind of simple value is compared: string, number, boolean', () => {
  assert.ok(echoMismatch({ name: 'A' }, { data: { name: 'B' } }));
  assert.ok(echoMismatch({ quantity: 3 }, { data: { quantity: 2 } }));
  assert.ok(echoMismatch({ archived: true }, { data: { archived: false } }));
  assert.ok(echoMismatch({ status: 'draft' }, { items: [{ status: 'published' }] }));
  assert.ok(echoMismatch({ done: false }, { data: { done: true } }));
});

test('matching state, case and spacing differences give no notice', () => {
  assert.equal(echoMismatch({ status: 'draft' }, { data: { status: 'Draft ' } }), undefined);
  assert.equal(echoMismatch({ quantity: 3 }, { data: { quantity: '3' } }), undefined);
  assert.equal(echoMismatch({ archived: true }, { data: { archived: true } }), undefined);
  assert.equal(echoMismatch({ a: 'x', b: 'y' }, { data: { a: 'x', b: 'y' } }), undefined);
  assert.equal(echoMismatch({ status: 'draft' }, 'ok'), undefined);
});

test('no verdict when the answer does not carry the key, when a read key is sent, or when one entity matches', () => {
  assert.equal(echoMismatch({ status: 'draft' }, { data: { id: '1' } }), undefined);
  assert.equal(echoMismatch({ limit: 10, query: 'x' }, { limit: 50, query: 'y' }), undefined);
  assert.equal(
    echoMismatch({ status: 'draft' }, { items: [{ status: 'published' }, { status: 'draft' }] }),
    undefined,
  );
  assert.equal(echoMismatch({ body: 'x'.repeat(300) }, { body: 'short' }), undefined);
});

test('values providers rewrite are not flagged: ids, dates, wrapped long text', () => {
  assert.equal(echoMismatch({ user_id: 'me' }, { data: { user_id: 'a1b2' } }), undefined);
  assert.equal(echoMismatch({ calendarId: 'primary' }, { data: { calendarId: 'x@y' } }), undefined);
  assert.equal(
    echoMismatch(
      { start: '2026-12-05T10:00:00' },
      { data: { start: '2026-12-05T10:00:00+02:00' } },
    ),
    undefined,
  );
  assert.equal(
    echoMismatch(
      { body: 'Meeting moved to Tuesday' },
      { data: { body: '<p>Meeting moved to Tuesday</p>' } },
    ),
    undefined,
  );
  assert.ok(
    echoMismatch(
      { body: 'Meeting moved to Tuesday' },
      { data: { body: 'Something else entirely' } },
    ),
  );
});

test('the notice is added to a plain answer and nothing else changes', () => {
  const answer = { successful: true, data: { status: 'published' } };
  const checked = withEchoCheck({ status: 'draft' }, answer) as Record<string, unknown>;
  assert.equal(checked.successful, true);
  assert.deepEqual(checked.data, answer.data);
  assert.match(String(checked.not_verified), /^NOT VERIFIED/);
  assert.equal(withEchoCheck({ status: 'published' }, answer), answer);
  const download = new Date(0);
  assert.equal(withEchoCheck({ status: 'draft' }, download), download);
  assert.deepEqual(withEchoCheck({ status: 'draft' }, ['x']), ['x']);
});

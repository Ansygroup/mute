import assert from 'node:assert/strict';
import test from 'node:test';
import * as autonomy from '../src/shared/autonomy.ts';

const { classificationOf, decideToolCall } = autonomy;
type ReadsOnly = (tool: string, params: unknown) => boolean;
const readsOnly = (autonomy as { readsOnly?: ReadsOnly }).readsOnly;

/*
 * The private browser holds the owner's signed-in sessions. A turn nobody started may read a page
 * through it, and may not touch one: a click, a typed field, a script or a download is the owner's
 * to approve, because the page decides what the control does.
 */
const initiative = { turnKind: 'initiative' as const, target: 'url=https://site.example' };
const call = (action: string) => ({
  tool: 'browser',
  ...initiative,
  read: readsOnly?.('browser', { action }) === true,
});

test('the browser is the owner to approve', () => {
  assert.equal(classificationOf('browser'), 'owner');
  assert.equal(classificationOf('browser_run'), 'owner');
});

test('only the steps that read a page are reads', () => {
  assert.ok(readsOnly, 'the map must publish the read rule the runtime uses');
  for (const action of ['open', 'snapshot', 'screenshot', 'tab_list', 'wait', 'scroll'])
    assert.equal(readsOnly!('browser', { action }), true, action);
  for (const action of ['click', 'press', 'fill', 'type', 'select', 'check', 'drag', 'evaluate'])
    assert.equal(readsOnly!('browser', { action }), false, action);
});

test('a background turn may open a page and read it', () => {
  assert.deepEqual(decideToolCall(call('open')), { allow: true });
  assert.deepEqual(decideToolCall(call('snapshot')), { allow: true });
});

test('a background turn may not click, type, run a script or download', () => {
  for (const action of [
    'click',
    'press',
    'fill',
    'type',
    'select',
    'check',
    'drag',
    'evaluate',
    'upload',
    'download',
    'handoff',
  ]) {
    assert.equal(
      decideToolCall(call(action)).allow,
      false,
      `${action} would run with nobody watching`,
    );
  }
});

test('browser_run has no unattended mode', () => {
  assert.equal(decideToolCall({ tool: 'browser_run', ...initiative, read: true }).allow, false);
});

test('the owner in the turn still runs every browser step', () => {
  assert.deepEqual(decideToolCall({ tool: 'browser', turnKind: 'interactive', target: '' }), {
    allow: true,
  });
});

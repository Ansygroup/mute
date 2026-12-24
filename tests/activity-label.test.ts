import assert from 'node:assert/strict';
import test from 'node:test';
import { labelTool, shownHost } from '../src/server/activity.ts';

/*
 * The record and the screen are two different things: the row keeps the host the browser was
 * actually on, with its www., and the label the owner reads drops it. A browser visit that keeps
 * its www. in the row and loses it on screen is the whole point of the split, so both halves are
 * asserted here rather than only the one that is easy to see.
 */
test('a visit is recorded with its www. and shown without it', () => {
  const recorded = 'www.example.com';
  assert.equal(shownHost(recorded), 'example.com', 'the display drops the www.');
  assert.deepEqual(
    labelTool('fetch content', null, recorded, true),
    { tool: 'Read example.com', app: null },
    'a fetched page reads without its www.',
  );
  assert.deepEqual(
    labelTool('nod browser', null, recorded, false),
    { tool: 'Browsing example.com', app: null },
    'a browser visit reads without its www., and never as the app',
  );
});

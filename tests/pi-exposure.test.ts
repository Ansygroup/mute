import assert from 'node:assert/strict';
import test from 'node:test';

import { browserGuideline, toolExposure } from '../src/providers/pi/index.ts';

const core = new Set(['send_message', 'read', 'bash', 'edit', 'write', 'react_to_message']);
const base = { freeTier: false, freeTierCore: core, restricted: false, compact: false };

test('a free-tier request declares only its core tools', () => {
  assert.equal(
    toolExposure({ name: 'send_message', eager: true }, { ...base, freeTier: true }),
    'direct',
  );
  assert.equal(
    toolExposure({ name: 'browser', eager: true }, { ...base, freeTier: true }),
    'deferred',
  );
});

test('a compact budget and a restricted request defer the rest', () => {
  assert.equal(
    toolExposure({ name: 'browser', eager: true }, { ...base, compact: true }),
    'deferred',
  );
  assert.equal(toolExposure({ name: 'browser' }, base), 'deferred');
  assert.equal(toolExposure({ name: 'browser', eager: true }, base), 'direct');
  // A restricted request is narrowed by its allow list, not by deferring what is left.
  assert.equal(toolExposure({ name: 'browser' }, { ...base, restricted: true }), 'direct');
});

test('an allow list exposes exactly what it allows', () => {
  const allowTool = (name: string) => name === 'browser';
  assert.equal(toolExposure({ name: 'browser' }, { ...base, allowTool }), 'direct');
  assert.equal(
    toolExposure({ name: 'browser' }, { ...base, allowTool, freeTier: true }),
    'deferred',
    'the free tier still wins over an allow list',
  );
});

test('the prompt never tells the model to call a tool the request does not offer', () => {
  const exposed = browserGuideline({ exposed: true, offered: true });
  assert.match(exposed ?? '', /^Use nod_browser for browser calls/);

  const deferred = browserGuideline({ exposed: false, offered: true });
  assert.match(deferred ?? '', /load it with mute_tool_search first/);
  assert.doesNotMatch(deferred ?? '', /^Use nod_browser for browser calls/);

  assert.equal(browserGuideline({ exposed: false, offered: false }), undefined);
});

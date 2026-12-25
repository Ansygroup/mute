import assert from 'node:assert/strict';
import test from 'node:test';
import { fitRequest } from '../src/server/request-log.ts';
import {
  forgetLoadedTools,
  loadedToolsFor,
  rememberLoadedTools,
} from '../src/providers/pi/loaded-tools.ts';
import { declaredTools } from '../src/providers/pi/index.ts';

test('a tool the search loaded stays loaded for the next call', () => {
  forgetLoadedTools('session-one');
  rememberLoadedTools('session-one', ['workspace_read', 'task']);
  const loaded = loadedToolsFor('session-one');
  assert.ok(loaded.has('workspace_read'));
  assert.ok(loaded.has('task'));
});

test('a tool that was already loaded is declared on the next request', () => {
  const tools = [
    { name: 'workspace_read', exposure: 'deferred' },
    { name: 'mute_browser', exposure: 'deferred' },
  ];
  const declared = declaredTools(tools, new Set(['workspace_read']), false);
  assert.ok(declared.includes('workspace_read'));
  assert.ok(!declared.includes('mute_browser'));
});

test('a browser tool loaded under its legacy declaration stays loaded', () => {
  forgetLoadedTools('session-legacy');
  rememberLoadedTools('session-legacy', ['nod_browser']);
  assert.ok(loadedToolsFor('session-legacy').has('mute_browser'));
});

test('fitting a request never clears what was loaded', () => {
  forgetLoadedTools('session-two');
  rememberLoadedTools('session-two', ['workspace_read']);
  const messages = [
    { role: 'system', content: 's' },
    ...Array.from({ length: 20 }, (_, index) => [
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: `c${index}`, function: { name: 'read', arguments: `{"path":"f${index}"}` } },
        ],
      },
      { role: 'tool', tool_call_id: `c${index}`, content: `${index}:${'x'.repeat(400)}` },
    ]).flat(),
    { role: 'user', content: 'answer now' },
  ];
  const fitted = fitRequest(JSON.stringify({ messages }), 3_000);
  assert.ok(fitted.trimmed);
  assert.ok(loadedToolsFor('session-two').has('workspace_read'));
});

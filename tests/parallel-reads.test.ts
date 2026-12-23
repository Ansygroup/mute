import assert from 'node:assert/strict';
import test from 'node:test';
import { parallelTools } from '../src/runtime/parallel-tools.ts';

/**
 * A step is a whole request, so a read that waits its turn costs a request. The pure reads run
 * together; anything that writes, or that carries page or app state, must stay in order.
 */
test('the pure reads run in one step', () => {
  for (const name of ['workspace_read', 'read_source', 'site_read', 'projects'])
    assert.ok(parallelTools.has(name), `${name} is a read and must not cost its own step`);
});

test('nothing that writes or carries state runs beside another call', () => {
  for (const name of [
    'files',
    'browser',
    'browser_run',
    'computer',
    'send_message',
    'pay',
    'sign_in',
  ])
    assert.ok(!parallelTools.has(name), `${name} must stay in order`);
});

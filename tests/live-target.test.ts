import assert from 'node:assert/strict';
import test from 'node:test';
import { liveEventFromAction } from '../src/shared/browser-live.ts';

test('a step carries the element it was aimed at, in the snapshot words', () => {
  const target = { ref: 'e12', role: 'button', name: 'Archive' };
  const click = liveEventFromAction({ action: 'click' }, [{ x: 0.2, y: 0.4 }], 1, target);
  assert.deepEqual(click, { type: 'click', points: [{ x: 0.2, y: 0.4 }], at: 1, target });
  const typing = liveEventFromAction({ action: 'fill' }, undefined, 2, target);
  assert.deepEqual(typing, { type: 'typing', at: 2, target });
});

test('a step with no element says nothing about one', () => {
  const click = liveEventFromAction({ action: 'click' }, [{ x: 0.2, y: 0.4 }], 3);
  assert.equal(click && 'target' in click, false);
  const key = liveEventFromAction({ action: 'press', key: 'Enter' }, undefined, 4);
  assert.deepEqual(key, { type: 'key', key: 'Enter', at: 4 });
});

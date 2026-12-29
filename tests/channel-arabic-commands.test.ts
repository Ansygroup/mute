import assert from 'node:assert/strict';
import test from 'node:test';
import { taskCommandOf } from '../src/server/channels.ts';

test('slash task commands keep their meaning', () => {
  assert.equal(taskCommandOf('/tasks'), 'tasks');
  assert.equal(taskCommandOf('/status'), 'status');
  assert.equal(taskCommandOf('/stop'), 'stop');
  assert.equal(taskCommandOf('/clear'), 'clear');
  assert.equal(taskCommandOf('/stop@MuteBot'), 'stop');
  assert.equal(taskCommandOf('  /STATUS  '), 'status');
});

test('arabic whole-message aliases map to the same commands', () => {
  assert.equal(taskCommandOf('ورّيني'), 'tasks');
  assert.equal(taskCommandOf('وريني'), 'tasks');
  assert.equal(taskCommandOf('/ورّيني'), 'tasks');
  assert.equal(taskCommandOf('وقّف'), 'stop');
  assert.equal(taskCommandOf('وقف'), 'stop');
  assert.equal(taskCommandOf('وقف!'), 'stop');
  assert.equal(taskCommandOf('الحالة'), 'status');
  assert.equal(taskCommandOf('الحاله'), 'status');
  assert.equal(taskCommandOf('الحالة؟'), 'status');
});

test('a sentence containing an alias word is an ordinary message', () => {
  assert.equal(taskCommandOf('وقف الشغل على التقرير'), undefined);
  assert.equal(taskCommandOf('وريني التقرير'), undefined);
  assert.equal(taskCommandOf('ايش الحالة اليوم'), undefined);
  assert.equal(taskCommandOf('hello'), undefined);
  assert.equal(taskCommandOf(''), undefined);
});

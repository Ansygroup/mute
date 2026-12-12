import assert from 'node:assert/strict';
import test from 'node:test';
import {
  captureDecision,
  captureLimit,
  createCaptureBudget,
} from '../src/server/artifact-capture.ts';

test('a deliverable is captured and the agent own working files are not', () => {
  assert.deepEqual(captureDecision({ name: 'quarterly-report.pdf' }), { captured: true });
  assert.deepEqual(captureDecision({ name: 'deck.pptx', path: 'tasks/7/deck.pptx' }), {
    captured: true,
  });
  assert.deepEqual(captureDecision({ name: 'chart.png', source: 'browser_screenshot' }), {
    captured: false,
    reason: 'screenshot',
  });
  for (const path of [
    'tmp/draft.docx',
    'logs/run.log',
    'node_modules/pkg/readme.md',
    '.cache/chunk.bin',
    'work/.hidden.xlsx',
    'notes.tmp',
    'build/out.pdf',
  ])
    assert.equal(captureDecision({ name: path, path }).captured, false, path);
});

test('one task cannot capture more than the limit', () => {
  const budget = createCaptureBudget();
  for (let index = 0; index < captureLimit; index++) assert.equal(budget.take().captured, true);
  assert.deepEqual(budget.take(), {
    captured: false,
    reason: `over ${captureLimit} files in one task`,
  });
  assert.equal(budget.used, captureLimit);
});

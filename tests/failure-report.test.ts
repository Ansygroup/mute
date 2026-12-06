import assert from 'node:assert/strict';
import test from 'node:test';
import { failureReport, reportText } from '../src/shared/failure-report.ts';

test('a report carries the cause, the last point, what was tried and what is needed', () => {
  const report = failureReport({
    cause: 'The provider answered 503 three times.',
    lastPoint: 'Draft written, not sent.',
    tried: ['Retried twice with backoff'],
    needed: 'A decision on whether to send tomorrow.',
  });
  assert.deepEqual(report, {
    cause: 'The provider answered 503 three times.',
    lastPoint: 'Draft written, not sent.',
    tried: ['Retried twice with backoff'],
    needed: 'A decision on whether to send tomorrow.',
  });
});

test('a cause or a last point that is empty is refused', () => {
  assert.throws(() => failureReport({ cause: ' ', lastPoint: 'x', tried: [] }), /cause/);
  assert.throws(() => failureReport({ cause: 'x', lastPoint: '  ', tried: [] }), /last point/);
});

test('an empty step is dropped from what was tried', () => {
  const report = failureReport({ cause: 'x', lastPoint: 'y', tried: [' a ', '', '  '] });
  assert.deepEqual(report.tried, ['a']);
});

test('a report with nothing needed says so instead of leaving it open', () => {
  assert.match(failureReport({ cause: 'x', lastPoint: 'y', tried: [] }).needed, /Nothing/);
});

test('the text has the four parts in order', () => {
  const text = reportText(
    failureReport({ cause: 'C', lastPoint: 'P', tried: ['T1', 'T2'], needed: 'N' }),
  );
  assert.equal(text, 'Cause: C\nLast point reached: P\nTried:\n- T1\n- T2\nNeeded from you: N');
});

test('a report with nothing tried still reads as a whole report', () => {
  const text = reportText(failureReport({ cause: 'C', lastPoint: 'P', tried: [] }));
  assert.match(text, /Tried:\nNothing was tried\./);
});

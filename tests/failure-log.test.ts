import assert from 'node:assert/strict';
import test from 'node:test';
import { logFailure } from '../src/ports/failure-log.ts';

function capture(run: () => void) {
  const lines: string[] = [];
  const original = console.error;
  console.error = (line: string) => {
    lines.push(line);
  };
  try {
    run();
  } finally {
    console.error = original;
  }
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

test('a failure logs the message the caller gives it', () => {
  const [line] = capture(() =>
    logFailure('turn_failed', new Error('boom'), { message: 'gemini-3.8-flash returned 429' }),
  );
  assert.equal(line.event, 'turn_failed');
  assert.equal(line.message, 'gemini-3.8-flash returned 429');
});

test('without a message from the caller the line keeps its old shape', () => {
  const [line] = capture(() => logFailure('turn_failed', new Error('boom')));
  assert.equal(line.name, 'Error');
  assert.equal('message' in line, false);
});

test('a long message is clipped, and other events stay quiet', () => {
  const long = 'x'.repeat(1_000);
  const [line] = capture(() => logFailure('turn_failed', new Error('boom'), { message: long }));
  assert.equal((line.message as string).length, 300);
  const [quiet] = capture(() => logFailure('connection_abandon', new Error('boom')));
  assert.equal('message' in quiet, false);
});

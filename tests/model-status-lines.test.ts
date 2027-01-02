import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cannotRunLine,
  failedLine,
  modelStatusPattern,
  modelStatusWords,
  preparingLine,
  startingLine,
} from '../src/shared/model-status-lines.mjs';

/*
 * The page writes a line while the model on this computer is not ready, and the packaged voice walk
 * reads that line to decide whether the press it made reached anything. The two used to be separate:
 * the sentences lived in the component and the reader kept a hand-written pair of phrases, so when
 * the app grew a third way to say "preparing" the walk failed over a page that was plainly working -
 * run 53253399716, "the press reached nothing", on a screen saying "Zero is starting on this
 * computer". These cases are the guard: a sentence the page can render has to match the reader, and
 * a sentence that is not preparation must not.
 */

test('every sentence the page can render while preparing matches the reader', () => {
  const pattern = modelStatusPattern();
  const preparing = [
    preparingLine(),
    preparingLine(', 2.5 GB'),
    preparingLine(', 900 MB of 2.5 GB'),
    startingLine(),
  ];
  for (const line of preparing) {
    assert.match(line, pattern, `the walk cannot see this line: ${line}`);
  }
});

test('a sentence that is not preparation does not match the reader', () => {
  const pattern = modelStatusPattern();
  for (const line of [failedLine(), failedLine('the download was interrupted'), cannotRunLine()]) {
    assert.doesNotMatch(line, pattern, `the walk would read this as preparation: ${line}`);
  }
});

test('the words are the only vocabulary, so a new one cannot land unseen', () => {
  const pattern = modelStatusPattern();
  const source = pattern.source;
  for (const word of modelStatusWords) {
    assert.ok(source.includes(word), `the pattern does not carry ${word}`);
  }
  // A sentence that carries none of the words is a sentence the walk cannot see, and the list is
  // what says so rather than a phrase written out a second time.
  assert.doesNotMatch('Zero is thinking about it on this computer.', pattern);
});

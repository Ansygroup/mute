import assert from 'node:assert/strict';
import test from 'node:test';
import { createPrepareSilence } from '../src/server/prepare-silence.ts';

/*
 * The line that would have answered the 240 seconds in ten minutes.
 *
 * The engine answered four prepares with 200 and then wrote nothing for four minutes, and nothing in
 * the log could tell "the download stalled" from "the download never started". This says which, once
 * per interval, and only when the recogniser is still in `not_downloaded` after a prepare was
 * acknowledged.
 */
function harness() {
  const lines: string[] = [];
  const silence = createPrepareSilence({ log: (line) => lines.push(line), intervalMs: 10_000 });
  return { silence, lines };
}

test('a prepare that was entered says nothing', () => {
  const { silence, lines } = harness();
  silence.asked(0, 'input');
  silence.observed('downloading', 60_000);
  silence.observed('ready', 120_000);
  assert.equal(lines.length, 0, `a prepare that ran wrote ${lines.length} lines`);
});

test('a prepare still not entered after the interval says so, and says which one', () => {
  const { silence, lines } = harness();
  silence.asked(0, 'input');
  silence.observed('not_downloaded', 9_999);
  assert.equal(lines.length, 0, 'inside the interval nothing is written');
  silence.observed('not_downloaded', 10_000);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[voice\] prepare status=still-not_downloaded after=10000 asked=input$/);
});

test('it says it once per interval, not on every poll', () => {
  const { silence, lines } = harness();
  silence.asked(0, 'input');
  for (let at = 10_000; at <= 60_000; at += 1_000) silence.observed('not_downloaded', at);
  assert.equal(lines.length, 6, `sixty polls over a minute wrote ${lines.length} lines`);
});

test('a status read before any prepare was asked says nothing', () => {
  const { silence, lines } = harness();
  silence.observed('not_downloaded', 500_000);
  assert.equal(lines.length, 0, 'no prepare was asked, so there is no silence to report');
});

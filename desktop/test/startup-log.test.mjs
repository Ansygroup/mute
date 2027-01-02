import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STARTUP_LOG_CAP_BYTES,
  STARTUP_LOG_KEEP_HEAD_BYTES,
  STARTUP_LOG_KEEP_TAIL_BYTES,
  rotatedStartupLog,
} from '../main/startup-log.mjs';

const line = (text) => `${new Date().toISOString()} ${text}\n`;
const filler = (bytes) => {
  let text = '';
  while (Buffer.byteLength(text) < bytes) text += line('x'.repeat(80));
  return text;
};

test('a log under the cap is returned unchanged', () => {
  const text = filler(1_000);
  assert.equal(rotatedStartupLog(text), text);
});

test('a rotated log keeps the prologue and the newest lines and says what it dropped', () => {
  const head = line('start version=0.10.33 commit=abc');
  const text = head + filler(STARTUP_LOG_CAP_BYTES) + line('the newest line');
  const rotated = rotatedStartupLog(text);
  assert.ok(
    rotated.startsWith(head),
    'the prologue survives, which is what a cold-start number is made of',
  );
  assert.ok(rotated.includes('the newest line'), 'the newest lines survive');
  assert.match(rotated, /bytes in between were left out/);
  assert.ok(Buffer.byteLength(rotated) <= STARTUP_LOG_CAP_BYTES);
  // Both cuts land on a line break: a reader never sees half a line.
  for (const row of rotated.trimEnd().split('\n'))
    assert.match(row, /^\d{4}-\d{2}-\d{2}T/, `every line is whole: ${row.slice(0, 40)}`);
});

test('a page error written mid-run does not survive a rotation, and the marker is the only trace', () => {
  /*
   * The measured limit behind the page-error record. The startup log is capped at 64 KiB and keeps
   * its first 8 KiB and its newest 24 KiB, so a line written in the middle of a profile that has
   * been opened enough times to rotate is dropped - the marker says bytes were left out, but not
   * which line. A first run's whole log was 8,020 bytes over 92 lines (run 53258707546), so the cap
   * is about eight such runs away; this test exists so nobody assumes a page error always survives.
   */
  const pageError = line(
    "Page error in AccountSettings: Cannot read properties of undefined (reading 'trim')",
  );
  const text = line('start') + filler(40 * 1024) + pageError + filler(40 * 1024);
  const rotated = rotatedStartupLog(text);
  assert.ok(
    !rotated.includes('Page error in AccountSettings'),
    'the middle is what rotation drops',
  );
  assert.match(rotated, /bytes in between were left out/);
  assert.ok(Buffer.byteLength(rotated) <= STARTUP_LOG_CAP_BYTES);
  assert.ok(STARTUP_LOG_KEEP_TAIL_BYTES < STARTUP_LOG_CAP_BYTES);
});

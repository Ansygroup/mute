// A step that fails has to say so. The runtime used to tell the screen about progress only: it sent
// "Preparing secure storage and tools…" before the storage step and nothing afterwards, so any
// failure in that step left the last line standing for the whole budget while the reason sat in a
// log. The ip6tables failure on Windows was that shape - "No chain/target/match by that name" in
// startup.log, an owner watching a preparation that would never finish.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { failureMessage, prepareWindowsRuntime } from '../runtime/windows.mjs';

const runtime = resolveRuntime();

function resolveRuntime() {
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'runtime');
}

test('a failed preparation sends one status naming the step, then throws', async () => {
  const seen = [];
  await assert.rejects(
    prepareWindowsRuntime(
      {
        dataRoot: join('/nonexistent-mute-root'),
        resourcesPath: join('/nonexistent-mute-resources'),
        onStatus: (value) => seen.push(value),
      },
      undefined,
    ),
  );
  const errors = seen.filter((value) => value.phase === 'error');
  assert.equal(errors.length, 1, 'a failure that sends no status is a screen that stands still');
  assert.match(errors[0].message, /could not finish preparing its computer/);
  assert.match(errors[0].message, new RegExp(`step: ${errors[0].stage}`));
  assert.ok(errors[0].failure, 'the log line and the screen sentence are different readers');
});

test('the owner sentence carries the step reason, trimmed, and the log keeps it whole', () => {
  const long = 'x'.repeat(400);
  const sentence = failureMessage('storage', { details: long });
  assert.match(sentence, /step: storage/);
  assert.ok(sentence.length < 260, 'the screen sentence stays a sentence');
  assert.ok(sentence.endsWith('…'), 'a trimmed reason says it was trimmed');
  assert.match(
    failureMessage('storage', { details: 'ip6tables: No chain' }),
    /ip6tables: No chain/,
  );
});

test('the funnel still sends the status before it rethrows', async () => {
  const source = await readFile(join(runtime, 'windows.mjs'), 'utf8');
  const send = source.indexOf("phase: 'error'");
  const rethrow = source.indexOf('throw Object.assign(error, { step })');
  assert.ok(send > -1, 'prepareWindowsRuntime sends a failure status');
  assert.ok(rethrow > send, 'the status goes out before the throw, not after it');
});

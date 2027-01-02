import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createEngineLog, keepsLine, redactLine } from '../main/engine-log.mjs';

/*
 * The engine log is evidence, so the tests are about what it keeps and what it must never keep:
 * the provider lines whole, a credential never, and the file bounded whatever a long run writes.
 */
const callLine =
  '[call] text.pollinations.ai turn=1 idx=0 model=openai stream=no prompt_chars=41 first_delta=612 total=1830ms out_tokens=12 out_chars=48 at=2026-12-21T09:40:12.345Z status=200 msgs=[user:1]';

test('a provider line is kept whole', () => {
  const directory = mkdtempSync(join(tmpdir(), 'engine-log-'));
  const log = createEngineLog({ directory });
  log.write(`${callLine}\n`);
  assert.equal(readFileSync(join(directory, 'engine.log'), 'utf8').trim(), callLine);
});

test('a line that carries no provider fact is dropped', () => {
  assert.equal(keepsLine('Vite ready in 300 ms'), false);
  assert.equal(keepsLine(callLine), true);
  assert.equal(keepsLine('[free-tier] served by openai status=200'), true);
});

test('a credential never reaches the file', () => {
  const line = redactLine(
    '[free-tier] request failed Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz0123456789',
  );
  assert.doesNotMatch(line, /sk-abcdefghijklmnopqrstuvwxyz/);
  assert.match(line, /<redacted>/);
  assert.match(redactLine('[call] token=abcdefghijklmnopqrstuvwxyz012345'), /<redacted>/);
});

test('a line split across two chunks is written once, whole', () => {
  const directory = mkdtempSync(join(tmpdir(), 'engine-log-'));
  const log = createEngineLog({ directory });
  log.write(callLine.slice(0, 20));
  log.write(`${callLine.slice(20)}\n`);
  const written = readFileSync(join(directory, 'engine.log'), 'utf8');
  assert.equal(written.trim(), callLine);
});

test('the file keeps its newest half rather than growing without limit', () => {
  const directory = mkdtempSync(join(tmpdir(), 'engine-log-'));
  const log = createEngineLog({ directory, limit: 4_000 });
  for (let index = 0; index < 200; index += 1) log.write(`${callLine} index=${index}\n`);
  const written = readFileSync(join(directory, 'engine.log'), 'utf8');
  assert.ok(written.length <= 4_000, `the file is ${written.length} bytes`);
  assert.match(written, /status=200/);
});

/*
 * The prepare line has to reach the file the walk ships, or the instrument is in a drawer.
 *
 * On 2027-01-01 a first-run walk was read for `[voice] prepare` and the line was not there - not
 * because nothing asked for the download, but because this filter keeps five prefixes and `[voice]`
 * was not one of them. The absence looked exactly like a fact.
 */
test('the voice prepare line is kept, and it says which download and what the engine answered', () => {
  const directory = mkdtempSync(join(tmpdir(), 'engine-log-'));
  const log = createEngineLog({ directory });
  const prepare = '[voice] prepare input status=200 ms=3418';
  log.write(`${prepare}\n`);
  assert.equal(keepsLine(prepare), true);
  assert.equal(readFileSync(join(directory, 'engine.log'), 'utf8').trim(), prepare);
  // The redaction rule is not weakened by keeping more lines: a long token in a voice line still goes.
  assert.equal(
    redactLine('[voice] prepare input status=200 token=abcdefghijklmnopqrstuvwxyz012345'),
    // The redaction pattern matches the key name too, which is the safe direction.
    '[voice] prepare input status=200 <redacted>',
  );
});

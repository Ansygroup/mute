// The engine's own lines are the only evidence of which provider answered and with what status.
// They were drained and thrown away, so a failed first run said "every provider is busy" with
// Nothing behind it. This keeps the lines that carry provider facts, redacted, in the profile's
// Logs folder, which the first-run check already prints whole.
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The prefixes worth keeping: each one carries a provider, a model, a status or a token count.
 *
 * `[voice]` is here because a first-run walk spent a night asking whether the recogniser download
 * was ever requested, and the one line that answers it - `[voice] prepare input status=200` - was
 * written to the engine's stdout and then dropped by this filter before it reached the file. An
 * instrument whose output is filtered out on the way to the artifact is in a drawer, and the absence
 * then reads as evidence that nothing happened.
 */
export const keptPrefixes = ['[call]', '[calls]', '[free-tier]', '[toolblock]', '[voice]'];

/** Bytes after which the file keeps only its newest half, so a long run cannot fill a disk. */
export const limitBytes = 256 * 1024;

/** Whether a line carries a provider fact, rather than one this file has no use for. */
export function keepsLine(line) {
  const text = line.trim();
  return keptPrefixes.some((prefix) => text.startsWith(prefix));
}

/** The same line with anything that could be a credential replaced. */
export function redactLine(line) {
  return line
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, '<redacted>')
    .replace(/\b(?:authorization|cookie|set-cookie)\s*:[^\r\n]+/gi, '<redacted>')
    .replace(/[A-Za-z0-9+/_=-]{24,}/g, '<redacted>');
}

/**
 * The file with everything but its newest half replaced by a marker that says what was dropped.
 *
 * Trimming to the newest half used to leave no trace, so `[voice] prepare` absent from engine.log
 * meant either "this build never prepared a recogniser" or "it did, and the line was rotated away" -
 * the same picture for two opposite facts, on the one line a walk reads to decide whether an
 * installed app has a recogniser. The startup log has written a byte-count marker on rotation since
 * its own version of this bug; this is the same shape, and the cut lands on a line break so a reader
 * never sees half a line.
 */
export function trimmedEngineLog(text, limit = limitBytes) {
  const value = String(text ?? '');
  if (Buffer.byteLength(value) <= limit) return value;
  const bytes = Buffer.from(value);
  let start = bytes.length - Math.floor(limit / 2);
  const nextBreak = bytes.indexOf(10, start);
  start = nextBreak === -1 ? start : nextBreak + 1;
  const kept = bytes.subarray(start);
  return (
    `engine.log kept its newest ${kept.length} bytes; ${start} bytes before them were dropped.\n` +
    kept.toString('utf8')
  );
}

function trim(path, limit) {
  if (statSync(path).size <= limit) return;
  writeFileSync(path, trimmedEngineLog(readFileSync(path, 'utf8'), limit), { mode: 0o600 });
}

/**
 * A sink for one engine's output: lines are buffered until they are whole, the ones that carry a
 * provider fact are kept and redacted, and the file is trimmed as it grows. Nothing else changes:
 * this writes a file and returns, and a failure to write is the caller's to swallow.
 */
export function createEngineLog({ directory, limit = limitBytes, path } = {}) {
  const file = path ?? join(directory, 'engine.log');
  let pending = '';
  const write = (chunk) => {
    pending += String(chunk ?? '');
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    const keep = lines.filter(keepsLine).map(redactLine);
    if (!keep.length) return;
    mkdirSync(directory ?? '.', { recursive: true, mode: 0o700 });
    appendFileSync(file, keep.map((line) => `${line}\n`).join(''), { mode: 0o600 });
    trim(file, limit);
  };
  return { path: file, write };
}

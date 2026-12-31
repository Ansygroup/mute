// What survives when the startup log gets big.
//
// The log is bounded so a long-running profile cannot fill a disk. Keeping only the newest half
// bounded it and threw away the part a benchmark needs: the first lines are the start record and
// the runtime preparation, which are exactly the events a cold-start number is made of, and they
// are gone by the time a long run is read. Keeping the first `headBytes` as well as the newest
// `tailBytes` bounds the file the same way and keeps the prologue.
//
// Both cuts land on a line break, so a reader never sees half a line, and the marker says how many
// bytes were left out so a gap is visible rather than inferred.
export const STARTUP_LOG_CAP_BYTES = 64 * 1024;
export const STARTUP_LOG_KEEP_HEAD_BYTES = 8 * 1024;
export const STARTUP_LOG_KEEP_TAIL_BYTES = 24 * 1024;

export function rotatedStartupLog(
  text,
  {
    capBytes = STARTUP_LOG_CAP_BYTES,
    headBytes = STARTUP_LOG_KEEP_HEAD_BYTES,
    tailBytes = STARTUP_LOG_KEEP_TAIL_BYTES,
  } = {},
) {
  const value = String(text ?? '');
  if (Buffer.byteLength(value) <= capBytes) return value;
  const bytes = Buffer.from(value);
  const headEnd = bytes.lastIndexOf(10, Math.min(headBytes, bytes.length) - 1);
  const head = bytes.subarray(0, headEnd === -1 ? 0 : headEnd + 1);
  let tailStart = bytes.length - tailBytes;
  if (tailStart <= head.length) tailStart = head.length;
  const nextBreak = bytes.indexOf(10, tailStart);
  tailStart = nextBreak === -1 ? tailStart : nextBreak + 1;
  const tail = bytes.subarray(tailStart);
  const leftOut = bytes.length - head.length - tail.length;
  const marker = Buffer.from(
    `${new Date().toISOString()} startup.log kept its first ${head.length} bytes and its newest ` +
      `${tail.length}; ${leftOut} bytes in between were left out.\n`,
  );
  return Buffer.concat([head, marker, tail]).toString('utf8');
}

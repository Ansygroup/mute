// The page's own record of what threw, in a file rotation cannot take away.
//
// The startup log is capped at 64 KiB and keeps its first 8 KiB and newest 24 KiB (startup-log.mjs),
// so a page error written mid-run is dropped once a profile has been opened enough times to rotate -
// measured in run 53258707546 at 8,020 bytes for a whole first run, so about eight runs away, which
// is exactly the age a machine that "worked when I tried it" reaches. This file is capped by count
// instead, so the newest errors are always the ones kept, and the startup-log line stays where it is
// because the cold-start numbers depend on that rotation.
//
// The file is created empty when the app starts, so its absence afterwards is a fact - the app never
// got that far - rather than the same picture as "nothing threw".

export const PAGE_ERROR_LOG_LIMIT = 200;
export const PAGE_ERROR_CAP_PREFIX = 'Page error log capped at';

export function pageErrorCapLine(limit = PAGE_ERROR_LOG_LIMIT) {
  return `${PAGE_ERROR_CAP_PREFIX} ${limit} entries; later errors are not recorded here.\n`;
}

/**
 * What to append for this entry, given how many lines the file already holds.
 *
 * `null` means write nothing: the cap has been reached and said so. The cap line is written once, so
 * a file at its limit and a file whose writer stopped both read as one thing only if this is wrong -
 * which is why the twenty-first entry says so instead of the file going quiet.
 */
export function pageErrorAppend({ existing, limit = PAGE_ERROR_LOG_LIMIT } = {}) {
  const lines = Number.isFinite(existing) ? existing : 0;
  if (lines < limit) return 'entry';
  if (lines === limit) return 'cap';
  return 'none';
}

/** The line a page error is recorded as, in the same shape the startup log uses. */
export function pageErrorLine({ message, component, at = new Date() }) {
  const text = typeof message === 'string' ? message.replace(/\s+/g, ' ').trim() : '';
  if (!text) return null;
  const where = typeof component === 'string' && component ? ` in ${component}` : '';
  return `${at.toISOString()} Page error${where}: ${text.slice(0, 500)}\n`;
}

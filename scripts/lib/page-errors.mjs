import { readFile } from 'node:fs/promises';

/*
 * Reading the page's error file after a run.
 *
 * The app creates `logs/page-errors.log` empty when it writes its first log line, so after a run
 * there are three different facts and a walk that cannot tell them apart reports the wrong one:
 * a missing file means the app never got that far, an empty file means nothing threw, and a file
 * with lines means something did. "No page errors" and "no file" are not the same green.
 */

export const PAGE_ERROR_CAP_PREFIX = 'Page error log capped at';

export async function readPageErrors(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (cause) {
    if (cause?.code === 'ENOENT')
      return { present: false, count: 0, capped: false, entries: [], unreadable: null };
    return {
      present: false,
      count: 0,
      capped: false,
      entries: [],
      unreadable: String(cause?.message ?? cause),
    };
  }
  const lines = text.split('\n').filter((line) => line.trim().length > 0);
  const capped = lines.some((line) => line.includes(PAGE_ERROR_CAP_PREFIX));
  return {
    present: true,
    count: lines.filter((line) => !line.includes(PAGE_ERROR_CAP_PREFIX)).length,
    capped,
    entries: lines.slice(-20),
    unreadable: null,
  };
}

/** What the run says about page errors, in a sentence that cannot be mistaken for a clean page. */
export function pageErrorSummary(read) {
  if (read.unreadable) return `page errors could not be read (${read.unreadable})`;
  if (!read.present)
    return 'no page-error file, so the app never reached its first log line and the page was never checked';
  if (read.count === 0) return 'no page errors recorded';
  const cap = read.capped ? ' and the file is at its cap, so later errors were not recorded' : '';
  return `${read.count} page error${read.count === 1 ? '' : 's'} recorded${cap}`;
}

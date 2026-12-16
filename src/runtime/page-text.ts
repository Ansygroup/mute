import { htmlText } from '../shared/html-text.ts';
import { previewableUrl } from '../shared/link-preview.ts';

/**
 * The page the owner linked, read before the request is built.
 *
 * The free tier declares no tools and one call a turn (`src/providers/pi/turn-calls.ts`), so a
 * page the model can only open through a tool is a page it cannot read at all: measured
 * 2026-12-16, the reply said the fetch needs a web-access provider key. The reading is injected
 * the way a document's is (`src/runtime/document-text.ts`), so this is testable with a fixture and
 * no network.
 */

/** How much of a page's text goes into the request. */
export const pageCharacters = 8_000;

/** How many links one turn reads. A message that lists twenty links is not a request to read twenty. */
export const pagesPerTurn = 2;

/** A page big enough to be worth reading, and small enough to read in one pass. */
export const pageBytes = 2 * 1024 * 1024;

/**
 * How long all the links of one turn may take together.
 *
 * The reading happens before the request, so it is time the owner waits for. A free-tier turn
 * already spends about a minute on its one call (measured 2026-12-15: p95 ~60 s), and a page that
 * hangs must not spend that again: measured on the link preview, a slow host answers well inside
 * this, and a host that does not is named as unread rather than waited for.
 */
export const pageBudgetMs = 8_000;

export type ReadPage = (
  url: string,
  limit: number,
  signal: AbortSignal,
) => Promise<{ html: string; finalUrl: string }>;

export type PageText = {
  url: string;
  title?: string;
  text?: string;
  error?: string;
  truncated?: boolean;
};

/**
 * The public links in a message, in the order they were written.
 *
 * `previewableUrl` is the same check the chat uses before it previews a link, so a sign-in, vault,
 * payment or token-bearing URL is never fetched here either, and a private address is refused
 * before any request is made.
 */
export function urlsIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`)\]]+/gi)) {
    const value = previewableUrl(match[0].replace(/[.,;:!?]+$/, ''));
    if (value && !found.includes(value)) found.push(value);
    if (found.length >= pagesPerTurn) break;
  }
  return found;
}

/**
 * The read, or the deadline that ended it.
 *
 * A reader that ignores its signal still has to end the turn on time: the abort is raced here
 * rather than trusted, so a host that never answers costs the budget and no more.
 */
function withDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted)
    return Promise.reject(new Error('The page was not read: it did not answer in time.'));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Error('The page was not read: it did not answer in time.'));
    signal.addEventListener('abort', abort, { once: true });
    void work.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}

/** Each link read, or the reason it could not be. One failure never stops the next link. */
export async function pageTexts(
  urls: readonly string[],
  read: ReadPage,
  options: { budgetMs?: number; signal?: AbortSignal } = {},
): Promise<PageText[]> {
  const out: PageText[] = [];
  const deadline = Date.now() + (options.budgetMs ?? pageBudgetMs);
  for (const url of urls.slice(0, pagesPerTurn)) {
    const remaining = deadline - Date.now();
    if (remaining < 250) {
      out.push({ url, error: 'The page was not read: this turn had no time left for it.' });
      continue;
    }
    const deadlineSignal = AbortSignal.timeout(remaining);
    const signal = options.signal
      ? AbortSignal.any([options.signal, deadlineSignal])
      : deadlineSignal;
    let found: { html: string; finalUrl: string };
    try {
      found = await withDeadline(read(url, pageBytes, signal), signal);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      out.push({ url, error: reason });
      continue;
    }
    const page = htmlText(found.html);
    if (!page.text.trim()) {
      out.push({ url: found.finalUrl || url, error: 'The page had no text I could read.' });
      continue;
    }
    const body = page.text.slice(0, pageCharacters);
    out.push({
      url: found.finalUrl || url,
      ...(page.title ? { title: page.title } : {}),
      text: body,
      ...(page.text.length > body.length ? { truncated: true } : {}),
    });
  }
  return out;
}

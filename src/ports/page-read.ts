/** A public page, fetched as markup. The caller has already checked the URL is public. */
export type PageReadResult = { html: string; finalUrl: string };

/**
 * Fetches one public page as markup, without a browser, a provider or a key.
 *
 * The port exists so the turn's reading can be tested with a fixture: the runtime passes the
 * function it was given, and everything after the bytes is the same code the turn runs.
 */
export interface PageReader {
  read(url: string, maxBytes: number, signal?: AbortSignal): Promise<PageReadResult>;
}

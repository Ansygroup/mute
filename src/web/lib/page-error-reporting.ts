import { desktopReportError, type RendererErrorDetail } from './desktop';

/**
 * How many page errors reach the shell in one session.
 *
 * The shell's log is a file with a size cap, and the page is the only thing that decides what goes
 * into it. A page stuck in a rejection loop would otherwise fill it with one line repeated until the
 * evidence a run needs is rotated away.
 */
export const PAGE_ERROR_REPORT_LIMIT = 20;
/** The same message is reported once per window: a throw in a render loop is one fault, not many. */
export const PAGE_ERROR_REPEAT_MS = 5 * 60_000;

/**
 * What a caught thing is, in the shape the shell records.
 *
 * `error` events carry the thrown value, `unhandledrejection` carries whatever was rejected, and a
 * rejection can be a string, an object with no `message`, or nothing at all. The record has to say
 * something either way: "Unknown error" in a log is still an entry that says a page threw.
 */
export function describeThrown(
  error: unknown,
  component: string | null = null,
): RendererErrorDetail {
  if (error instanceof Error)
    return {
      message: error.message,
      component,
      ...(error.stack ? { stack: error.stack } : {}),
    };
  return {
    message: typeof error === 'string' && error ? error : 'Unknown error',
    component,
  };
}

/**
 * A reporter that sends each distinct page error to the shell once, up to a session cap.
 *
 * An error boundary only sees errors thrown while React is rendering. A throw in an effect, an event
 * handler, or an async callback reaches `window.onerror` instead - and that route ended in
 * `recordFeedbackError`, which returns early with no owner id and so recorded nothing on a first run
 * with no session. Both routes were silent; this closes the second one.
 */
export function createPageErrorReporter(
  send: (detail: RendererErrorDetail) => void = desktopReportError,
) {
  const seen = new Map<string, number>();
  let sent = 0;
  return (detail: RendererErrorDetail, now = Date.now()) => {
    const key = `${detail.component ?? ''}\n${detail.message}`;
    const last = seen.get(key);
    if (last !== undefined && now - last < PAGE_ERROR_REPEAT_MS) return false;
    if (sent >= PAGE_ERROR_REPORT_LIMIT) return false;
    seen.set(key, now);
    sent += 1;
    send(detail);
    return true;
  };
}

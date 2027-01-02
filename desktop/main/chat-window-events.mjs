// What the chat window's page did, written down while it happens.
//
// Run 572 (2027-01-02) is why this exists. The window was created, the engine served the document,
// a renderer process existed, and 121 seconds later the app failed the window with "the page never
// asked the app for anything" - and nothing in any log said whether the document was ever parsed or
// what the page said about it. The three instruments that should have answered were all silent for
// their own reasons: the engine runs Fastify with `logger: false` so no request is ever recorded,
// `page-errors.log` is filled by the page's own reporter and can only speak once the page's script
// has run, and nothing captured the renderer's console at all. An app that can be open, loading and
// silent while every log says nothing is wrong is worse than the fault it hides.
//
// So: three navigation stamps, which separate "the document was handed over and never parsed" from
// "the document was parsed", and the renderer's own console at the two levels that carry a fault.
//
// The console is bounded on purpose, and the bound is in this file rather than implied: a page that
// throws in a loop must not fill a disk. Only the error and warning levels are written, and only
// their text - a `console.log` argument can be anything the page chose to print, including what a
// person typed, and a diagnostic that leaks that is worse than the blindness it fixes.

/** How many renderer console messages one window may write before the rest are dropped. */
export const CHAT_CONSOLE_CAP = 20;
/** How many characters of one console message are kept. */
export const CHAT_CONSOLE_CHARS = 300;

const oneLine = (text) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * `did-start-navigation`'s arguments, in either shape Electron has given them.
 *
 * Electron 44 hands the listener `(event, details)` with `{ url, isSameDocument, isMainFrame }`.
 * Older builds handed five positional arguments, and a handler that only knows one shape reads
 * `undefined` for the frame flag and writes a subframe navigation as though the window had moved.
 */
export function navigationDetails(args) {
  const details = detailsArgument(args, ['isMainFrame', 'url', 'isSameDocument']);
  if (details)
    return {
      url: typeof details.url === 'string' ? details.url : '',
      isMainFrame: details.isMainFrame !== false,
      isSameDocument: details.isSameDocument === true,
    };
  const [, url, isInPlace, isMainFrame] = args;
  return {
    url: typeof url === 'string' ? url : '',
    isMainFrame: isMainFrame !== false,
    isSameDocument: isInPlace === true,
  };
}

/**
 * The details object among a listener's arguments, wherever the shape puts it.
 *
 * A listener hands `(event, details)` on Electron 44 and `(event, url, ...)` or
 * `(event, level, ...)` on older builds, so the object is at index 1 in one shape and absent in the
 * other. Reading only index 0 found neither: the event carries none of these fields, so the object
 * fell through to the positional branch and was read as a level or a url. That is how the console
 * handler came to write nothing while its own comment said a handler must not.
 *
 * Index 1 wins when it is an object, because that is the argument a listener puts it in. Index 0 is
 * read only when the function is called with the details alone, which is how the cases call it.
 */
function detailsArgument(args, keys) {
  const carries = (value) =>
    value !== null && typeof value === 'object' && keys.some((key) => key in value);
  if (carries(args[1])) return args[1];
  if (args.length === 1 && carries(args[0])) return args[0];
  return undefined;
}

/**
 * `console-message`'s arguments, in either shape Electron has given them.
 *
 * Electron 44 hands `(event, details)` with `{ level, message, lineNumber, sourceId }`; older builds
 * handed `(event, level, message, line, sourceId)` with a numeric level. Both are read, because a
 * handler that silently reads `undefined` from the newer shape would write nothing and look exactly
 * like a page that logged nothing.
 */
export function consoleDetails(args) {
  const details = detailsArgument(args, ['level', 'message']);
  if (details)
    return {
      level: typeof details.level === 'string' ? details.level : levelName(details.level),
      message: typeof details.message === 'string' ? details.message : '',
      lineNumber: Number(details.lineNumber ?? 0),
      sourceId: typeof details.sourceId === 'string' ? details.sourceId : '',
    };
  const [, level, message, lineNumber, sourceId] = args;
  return {
    level: levelName(level),
    message: typeof message === 'string' ? message : '',
    lineNumber: Number(lineNumber ?? 0),
    sourceId: typeof sourceId === 'string' ? sourceId : '',
  };
}

const levelName = (level) =>
  typeof level === 'number'
    ? (['debug', 'info', 'warning', 'error'][level] ?? String(level))
    : String(level ?? '');

/** The line a main-frame navigation writes, or undefined for one that is not the window's own. */
export function navigationLine(kind, details) {
  if (!details?.isMainFrame) return undefined;
  if (kind === 'started')
    return `Chat window navigation started. sameDocument=${details.isSameDocument === true}`;
  if (kind === 'parsed') return 'Chat window document parsed.';
  if (kind === 'finished') return 'Chat window finished loading.';
  throw new TypeError(`chat-window-events does not know the navigation kind ${kind}`);
}

/**
 * The line one console message writes, or undefined when it is not a level that carries a fault.
 *
 * `sent` is how many lines this window has already written, so the cap is the caller's count and
 * this function's rule. A message that would exceed it returns undefined and the caller writes the
 * cap line once.
 */
export function consoleLine(details, sent = 0) {
  const level = details?.level;
  if (level !== 'error' && level !== 'warning') return undefined;
  if (sent >= CHAT_CONSOLE_CAP) return undefined;
  const text = oneLine(details.message).slice(0, CHAT_CONSOLE_CHARS);
  const where = details.sourceId ? ` ${details.sourceId}:${details.lineNumber}` : '';
  return `Chat window console ${level}: ${text}${where}`;
}

/** The one line that says the cap was reached, so a reader is not told the page went quiet. */
export function consoleCapLine() {
  return `Chat window console: only the first ${CHAT_CONSOLE_CAP} messages of this window were written.`;
}

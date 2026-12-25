// What the page's own scripts did, read from the browser's network record rather than from the page.
//
// The page cannot answer this about itself. desktop/ui/index.html ships
// `default-src 'none'; script-src 'self'; …` with no connect-src, so connect-src falls back to
// `default-src 'none'` and a fetch() of the page's own script from inside the page is refused before
// it leaves the renderer. Every script then reads "Failed to fetch" whether it loaded and mounted or
// was never there: release-verify run 51822479751 printed exactly that for the one script the page
// has, ./setup.js, which had loaded. A confident line that means nothing is worse than no line.
//
// The browser records the request itself, and a page's Content-Security-Policy does not govern what
// the browser reports over the protocol, so these states come from the driver's Network domain. When
// the request was made before this check attached, the Network domain never saw it, so the frame's
// own resource tree answers instead: it is a record of what the page got, not a live subscription,
// and it is readable at any time. Which instrument answered is printed with the state, and a status
// is only ever printed when the browser sent one.
//
// loaded        a request for the url finished, and either the browser gave a 2xx or 3xx status or
//               gave none at all, which is what a file:// load looks like.
// missing       a 4xx or 5xx status, or a load that failed because the file is not there.
// not attempted the page names the script and the browser never asked for it.
// failed        the load failed for some other reason, in the browser's own words.
// no answer     the request was sent and the browser neither finished nor failed it.
//
// A status is printed only when the browser sent one.

// A failure that means the file is not there, rather than a load that broke for another reason.
const ABSENT = /ERR_FILE_NOT_FOUND|ERR_NAME_NOT_RESOLVED|ERR_INVALID_URL|ERR_CONNECTION_REFUSED/;

function stateOf(record) {
  if (!record) return { state: 'not attempted', detail: '' };
  if (record.failure) {
    const failure = String(record.failure);
    return ABSENT.test(failure)
      ? { state: 'missing', detail: failure }
      : { state: 'failed', detail: failure };
  }
  if (Number.isFinite(record.status) && Number(record.status) > 0) {
    const status = Number(record.status);
    if (status >= 200 && status < 400) return { state: 'loaded', detail: `status ${status}` };
    if (status >= 400) return { state: 'missing', detail: `status ${status}` };
    return { state: 'failed', detail: `status ${status}` };
  }
  // A status of zero is the browser saying it has no HTTP status for this load, which is what a
  // file:// script looks like. Reading it as a status made a script that loaded print
  // "failed (status 0)", which is the same confident-and-wrong line this module exists to replace.
  if (record.finished) return { state: 'loaded', detail: 'no status on this scheme' };
  return { state: 'no answer', detail: 'the request was sent and nothing came back' };
}

// The frame's resource tree answers the same question for a load the Network domain never saw. A
// resource the frame lists loaded; one it marks failed did not; one it does not list was never
// asked for. `null` means the tree could not be read at all, which is not the same as empty.
function treeOf(entry) {
  if (!entry) return { state: 'not attempted', detail: 'the frame does not list it' };
  if (entry.failed) return { state: 'missing', detail: 'the frame says the load failed' };
  if (entry.canceled) return { state: 'failed', detail: 'the frame says the load was cancelled' };
  return { state: 'loaded', detail: 'listed by the frame, no status' };
}

function tail(url) {
  const withoutQuery = String(url).split('?')[0].split('#')[0];
  const parts = withoutQuery.split('/');
  return parts[parts.length - 1] || withoutQuery;
}

// One entry per script the page names, in the page's own order. The last record for a url wins: a
// retry or a redirect leaves two, and what the run needs is where the request ended up.
export function scriptStates(sources, records, tree) {
  const list = Array.isArray(records) ? records : [];
  const resources = Array.isArray(tree) ? tree : null;
  return (sources ?? []).map((src) => {
    const matching = list.filter((record) => record && record.url === src);
    if (matching.length) return { src, ...stateOf(matching[matching.length - 1]) };
    if (!resources)
      return {
        src,
        state: 'not observed',
        detail: 'no request was recorded and the frame tree could not be read',
      };
    return { src, ...treeOf(resources.find((entry) => entry && entry.url === src)) };
  });
}

// The line a failure prints. It says "not observed" rather than a state when the browser recorded
// nothing at all, because a driver that never enabled the Network domain and a page whose scripts
// never loaded must not read the same.
export function describeScripts(sources, records, tree) {
  const named = sources ?? [];
  if (!named.length) return 'none on the page';
  const list = Array.isArray(records) ? records : [];
  if (!list.length && !Array.isArray(tree))
    return `not observed: the browser recorded no request and the frame tree could not be read, so nothing can be said about the ${named.length} script(s) the page names`;
  return scriptStates(named, list, tree)
    .map(({ src, state, detail }) => {
      const where = state === 'loaded' ? tail(src) : `${tail(src)} at ${src}`;
      return `${where} ${state}${detail ? ` (${detail})` : ''}`;
    })
    .join('; ');
}

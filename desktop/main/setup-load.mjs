/*
 * The setup document is answered by the main process, so the load that fetches it fails whenever the
 * main thread is inside a native call. On 2027-01-01 that happened on a fresh install: the thread was
 * blocked for 22,752 ms opening files, the load of `mute-setup://app/index.html` failed, and `failed()`
 * destroyed the window and told the person to quit and open the app again - for a fault that was
 * already over. A cause that lasted seconds was turned into an outcome that lasts until they act, and
 * it was turned into one on the first attempt.
 *
 * So the load is asked for again before anything is destroyed, within limits that are written down
 * here rather than implied:
 *
 * - **Every attempt is bounded.** `loadURL` has no timeout of its own, so an attempt that never
 *   settles would sit inside the loop forever and no retry would ever happen. A load that is hung
 *   is not the same fault as a load that failed, but it is the same window nobody is serving.
 * - **A superseded load is not a failure.** `showSettings` reassigns `setupWindowLoaded` on every
 *   open and every section change, and the newer call aborts the older one, which rejects with
 *   `ERR_ABORTED`. That is a navigation the person asked for, so the older loop stops: it does not
 *   reload the address they left and it does not destroy the window the newer call is filling.
 * - **An attempt from an older call returns without loading.** The generation token is checked
 *   before every attempt and before `failed` is ever called, so a loop that has been overtaken
 *   cannot act on its stale address at all.
 */

/**
 * Waits before each retry: five attempts in all, 27 s of waiting, and the fourth wait is long
 * enough that the last attempt lands after the measured 22,752 ms block.
 */
export const SETUP_LOAD_RETRY_MS = [1_000, 3_000, 8_000, 15_000];

/**
 * How long one attempt may take before it is treated as hung.
 *
 * The setup document is a handful of local files behind a protocol this process answers, so fifteen
 * seconds is not a tight budget for it. With the waits above, the worst case - every attempt hanging
 * - is 27 s of waiting plus five times this, 102 s, which is inside the window deadline's 120 s of
 * silence. A budget that outlasted the deadline would make the retry pointless: the deadline would
 * give up on the window first.
 */
export const SETUP_LOAD_TIMEOUT_MS = 15_000;

/*
 * Failures that will not improve by being repeated: the address itself is wrong, which is a defect in
 * this file rather than a slow machine. Everything else - a refusal, a thread that was busy - is
 * worth one more attempt.
 */
const PERMANENT_LOAD_CODES = new Set([
  'ERR_INVALID_URL',
  'ERR_UNKNOWN_URL_SCHEME',
  'ERR_FILE_NOT_FOUND',
  'ERR_NAME_NOT_RESOLVED',
  'ERR_ADDRESS_INVALID',
]);

/**
 * A load that was aborted because something else took the window. Not a failure to report, and not
 * something to ask for again: the newer navigation is the one that matters.
 */
const SUPERSEDED_LOAD_CODES = new Set(['ERR_ABORTED']);

/** The code this module uses for its own per-attempt timeout. */
export const SETUP_LOAD_TIMEOUT_CODE = 'ERR_LOAD_TIMEOUT';

/** How many times the setup document is asked for before the window is given up on. */
export function setupLoadAttempts() {
  return SETUP_LOAD_RETRY_MS.length + 1;
}

/** The longest the waits alone can take, before any attempt's own time is counted. */
export function setupLoadBudgetMs() {
  return SETUP_LOAD_RETRY_MS.reduce((total, wait) => total + wait, 0);
}

/** The longest a failing load can take in total, waits and attempts together. */
export function setupLoadWorstCaseMs(timeoutMs = SETUP_LOAD_TIMEOUT_MS) {
  return setupLoadBudgetMs() + setupLoadAttempts() * timeoutMs;
}

/**
 * What to do about a failed attempt.
 * @param {{ attempt?: number, code?: string }} [failure]
 * @returns {{ retry: true, delayMs: number } | { retry: false, reason: 'permanent' | 'exhausted' | 'superseded' }}
 */
export function loadRetryVerdict({ attempt = 0, code } = {}) {
  if (code && SUPERSEDED_LOAD_CODES.has(code)) return { retry: false, reason: 'superseded' };
  if (code && PERMANENT_LOAD_CODES.has(code)) return { retry: false, reason: 'permanent' };
  const delayMs = SETUP_LOAD_RETRY_MS[attempt];
  if (delayMs === undefined) return { retry: false, reason: 'exhausted' };
  return { retry: true, delayMs };
}

/** One attempt, bounded: a load that never settles rejects instead of holding the loop. */
function bounded(load, attempt, timeoutMs) {
  let timer;
  const expiry = new Promise((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          Object.assign(new Error(`The setup document did not answer in ${timeoutMs}ms.`), {
            code: SETUP_LOAD_TIMEOUT_CODE,
          }),
        ),
      timeoutMs,
    );
  });
  return Promise.race([load(attempt), expiry]).finally(() => clearTimeout(timer));
}

/**
 * Ask for the setup document, and ask again when the attempt failed, before anything is destroyed.
 *
 * `failed` is called once, with the last error, and only when there is no attempt left and this call
 * is still the one that owns the window. A load that succeeds on any attempt resolves; a load that
 * was superseded by a newer call returns without calling `failed` and without loading again.
 *
 * @param {{
 *   load: (attempt: number) => Promise<unknown>,
 *   failed: (error: unknown) => void,
 *   sleep?: (ms: number) => Promise<unknown>,
 *   note?: (fact: { attempt: number, delayMs: number, code?: string }) => void,
 *   isCurrent?: () => boolean,
 *   timeoutMs?: number,
 * }} options
 */
export async function loadSetupWithRetry({
  load,
  failed,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  note = () => {},
  isCurrent = () => true,
  timeoutMs = SETUP_LOAD_TIMEOUT_MS,
}) {
  for (let attempt = 0; ; attempt += 1) {
    if (!isCurrent()) return { loaded: false, attempts: attempt, reason: 'replaced' };
    try {
      await bounded(load, attempt, timeoutMs);
      return { loaded: true, attempts: attempt + 1 };
    } catch (error) {
      const verdict = loadRetryVerdict({ attempt, code: error?.code });
      if (!verdict.retry) {
        // A superseded load is not a failure, and a loop that has been overtaken has no business
        // acting on the window at all.
        if (verdict.reason === 'superseded' || !isCurrent())
          return { loaded: false, attempts: attempt + 1, reason: verdict.reason };
        failed(error);
        return { loaded: false, attempts: attempt + 1, reason: verdict.reason };
      }
      note({ attempt: attempt + 1, delayMs: verdict.delayMs, code: error?.code });
      await sleep(verdict.delayMs);
    }
  }
}

import type { AppState } from '../../shared/contracts';

// The one request that opens the conversation.
//
// A deadline on it exists to stop a genuine hang, and it used to be a single 15-second kill switch:
// a fresh Windows install whose update was preparing or downloading answered the state read late,
// the renderer gave up, and the person was left with "The chat update did not finish within 15
// seconds. Try again" - a button that fails the same way. The chat is the product and an update is
// background, so a timeout is not a verdict while the desktop says it is busy with itself.
//
// So: every attempt keeps the deadline, and a timeout is followed by another attempt. One extra
// attempt covers a transient stall; while the desktop reports it is preparing or downloading an
// update the attempts continue for as long as that holds, and the message names the phase rather
// than the symptom, the way the model notice and the voice line do.

export const STATE_ATTEMPT_TIMEOUT_MS = 15_000;
export const STATE_RETRY_MS = 3_000;

export type BusyPhase = 'preparing' | 'downloading';

export function busyPhase(phase: string | undefined): BusyPhase | undefined {
  return phase === 'preparing' || phase === 'downloading' ? phase : undefined;
}

export function busyMessage(phase: BusyPhase) {
  return phase === 'preparing'
    ? 'Mute is preparing the update. The chat opens when it is done.'
    : 'Mute is downloading the update. The chat opens when it is done.';
}

type ReadOptions = {
  signal: AbortSignal;
  read: (signal: AbortSignal) => Promise<AppState>;
  phase: () => Promise<string | undefined>;
  onPhase: (message: string) => void;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  attemptTimeoutMs?: number;
  retryMs?: number;
};

function waitFor(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    function stop() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Read the app state, and keep trying while the app says it is busy with an update.
 *
 * `read` is given a signal that carries the attempt's own deadline; a rejection whose name is
 * `TimeoutError` means that deadline fired, and anything else is the caller's to handle.
 */
export async function readStateWhileBusy({
  signal,
  read,
  phase,
  onPhase,
  wait = waitFor,
  attemptTimeoutMs = STATE_ATTEMPT_TIMEOUT_MS,
  retryMs = STATE_RETRY_MS,
}: ReadOptions): Promise<AppState> {
  let retried = false;
  for (;;) {
    try {
      return await read(AbortSignal.any([signal, AbortSignal.timeout(attemptTimeoutMs)]));
    } catch (cause) {
      if (signal.aborted) throw cause;
      if ((cause as { name?: string })?.name !== 'TimeoutError') throw cause;
      const busy = busyPhase(await phase().catch(() => undefined));
      // One free attempt for a stall that is not an update; after that, a stall with no phase to
      // name is reported, because there is nothing true to say about it.
      if (!busy && retried) throw cause;
      retried = true;
      if (busy) onPhase(busyMessage(busy));
      await wait(busy ? retryMs : 1_000, signal);
    }
  }
}

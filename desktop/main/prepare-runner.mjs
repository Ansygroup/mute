// The main-process half: fork the child, watch it, and turn what it says into the four states.
//
// The rules the patch is built on:
// - a child that dies without answering is a transport failure and is retried once, because the
//   likely cause is the fork itself rather than the bytes;
// - a child that answers "the image is the wrong size" is not retried, because the same archive will
//   produce the same wrong size and a retry only costs another 3 GB of disk;
// - every exit path settles the promise, so a caller can never wait forever on a child that is gone.
export const prepareStates = ['queued', 'preparing', 'prepared', 'failed'];

export function runPrepareImage({
  fork,
  job,
  onState = () => {},
  onProgress = () => {},
  retryDelayMs = 0,
  wait = (ms) => new Promise((accept) => setTimeout(accept, ms)),
  attempts = 2,
} = {}) {
  if (typeof fork !== 'function') throw new Error('runPrepareImage needs a way to fork.');
  const attempt = (left) =>
    new Promise((resolve, reject) => {
      let settled = false;
      let child;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        try {
          child?.kill?.();
        } catch {
          // A child that is already gone cannot be killed twice.
        }
        if (error) reject(error);
        else resolve();
      };
      const state = (name) => {
        if (!prepareStates.includes(name)) return;
        onState(name);
      };
      try {
        child = fork(job);
      } catch (error) {
        finish(
          Object.assign(new Error(`The image process could not be started: ${error.message}`), {
            retryable: true,
          }),
        );
        return;
      }
      child?.on?.('message', (message) => {
        const data = message?.data ?? message;
        if (!data || typeof data !== 'object') return;
        if (data.type === 'state') return state(data.state);
        if (data.type === 'progress') return onProgress({ expanded: data.expanded, of: data.of });
        if (data.type === 'done') return finish(null);
        if (data.type === 'failed') {
          state('failed');
          const error = Object.assign(
            new Error(String(data.message ?? 'The image process failed.')),
            {
              retryable: data.retryable !== false,
            },
          );
          return finish(error);
        }
      });
      child?.once?.('exit', (code) => {
        if (settled) return;
        state('failed');
        /*
         * The child's own last words, because an exit code is not a reason. When the preparation
         * child died on a missing import, the sentence a person saw was "stopped without answering
         * (exit 1)", and nine hours of builds looked like a download that never began.
         */
        const said = child?.said?.() ?? '';
        finish(
          Object.assign(
            new Error(
              `The image process stopped without answering (exit ${code})${said ? `: ${said}` : ''}.`,
            ),
            { retryable: true },
          ),
        );
      });
      child?.once?.('error', (error) => {
        state('failed');
        finish(
          Object.assign(new Error(`The image process failed: ${error?.message ?? error}`), {
            retryable: true,
          }),
        );
      });
    }).catch(async (error) => {
      // One more try for a transport failure, and none for anything the bytes decided.
      if (error?.retryable === false || left <= 1) throw error;
      if (retryDelayMs) await wait(retryDelayMs);
      return attempt(left - 1);
    });
  return attempt(attempts);
}

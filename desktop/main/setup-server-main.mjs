/*
 * The main-process half of the setup server: start the child, learn its port, and stop it.
 *
 * The wait is bounded and every exit path settles, for the same reason `prepare-runner` does it: a
 * caller that waits forever on a child that never answered is a window that never opens, and the
 * sentence a person reads would be about nothing at all. If the child does not answer in time, the
 * caller is told, and the window's own load failure says the rest.
 */
import { setupPrefix } from './setup-server.mjs';

/** How long the child gets to bind a port before the app stops waiting for it. */
export const setupServerStartMs = 10_000;

/**
 * Start the server child and resolve with its address.
 *
 * @param {{
 *   fork: (options: { root: string, nonce: string }) => {
 *     on?: (event: string, listener: (message: unknown) => void) => void,
 *     kill?: () => void,
 *     postMessage?: (message: unknown) => void,
 *   },
 *   root: string,
 *   nonce: string,
 *   timeoutMs?: number,
 * }} options
 * @returns {Promise<{ origin: string, nonce: string, stop: () => void }>}
 */
export function startSetupServer({ fork, root, nonce, timeoutMs = setupServerStartMs }) {
  if (typeof fork !== 'function') throw new Error('startSetupServer needs a way to fork.');
  return new Promise((resolve, reject) => {
    let settled = false;
    let child;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child?.kill?.();
      } catch {
        // A child that is already gone cannot be killed twice.
      }
      reject(
        new Error(
          `The setup server did not answer within ${timeoutMs}ms, so the window has no document.`,
        ),
      );
    }, timeoutMs);
    const stop = () => {
      clearTimeout(timer);
      try {
        child?.kill?.();
      } catch {
        // Already gone.
      }
    };
    try {
      child = fork({ root, nonce });
    } catch (error) {
      clearTimeout(timer);
      settled = true;
      reject(new Error(`The setup server could not be started: ${error.message}`));
      return;
    }
    child?.on?.('message', (message) => {
      const data = message?.data ?? message;
      if (!data || typeof data !== 'object' || settled) return;
      if (data.type === 'failed') {
        settled = true;
        stop();
        reject(new Error(`The setup server failed: ${String(data.message ?? 'no reason given')}`));
        return;
      }
      if (data.type !== 'listening' || typeof data.port !== 'number') return;
      settled = true;
      clearTimeout(timer);
      resolve({ origin: `http://127.0.0.1:${data.port}`, nonce, stop });
    });
  });
}

/** The address a window loads the document from. */
export function setupDocumentUrl({ origin, nonce, search = '' }) {
  return `${origin}${setupPrefix(nonce)}index.html${search}`;
}

import { hostname } from 'node:os';

/**
 * The machine whose screen the live region shows.
 *
 * Not a label and not a guess: it is the browser's own container, or — for a
 * deployment that runs the app and Chromium in one image — this host, by the name
 * the system gives it. The kind travels with it so the panel can say which it is.
 */
export function machineIdentity(env: NodeJS.ProcessEnv = process.env): {
  name: string;
  kind: 'container' | 'computer';
} {
  const container = env.BROWSER_CONTAINER?.trim() || 'mute-browser';
  return container === 'local'
    ? { name: hostname(), kind: 'computer' }
    : { name: container, kind: 'container' };
}

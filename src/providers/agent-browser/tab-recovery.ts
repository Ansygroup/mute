import { DaemonCommandError } from './screens.ts';

/*
 * A bound tab can disappear under the provider: the container's browser drops
 * the target, and every later action fails with tab_gone until something binds
 * a tab again. It is intermittent, so the only place it shows up today is a
 * test that fails once in a while on a machine nobody is watching.
 *
 * Only reads are retried after a rebind. A click that fails this way may still
 * have reached the page before the tab died, and running it twice is a double
 * click on a real button.
 */
const READ_ONLY_ACTIONS = new Set(['snapshot', 'evaluate', 'wait', 'tab_list']);

export function tabGone(error: unknown): { lastUrl?: string } | undefined {
  if (!(error instanceof DaemonCommandError)) return undefined;
  // The daemon's own words live in detail; the message is the same always.
  const message = error.detail ?? error.message ?? '';
  if (!message.includes('tab_gone')) return undefined;
  const match = /last url (\S+?)\)/.exec(message);
  return { lastUrl: match?.[1] };
}

export function canRebindAfter(action: string, error: unknown): boolean {
  return READ_ONLY_ACTIONS.has(action) && tabGone(error) !== undefined;
}

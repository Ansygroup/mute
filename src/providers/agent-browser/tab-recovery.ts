import { DaemonCommandError } from './screens.ts';

/*
 * A bound tab can disappear under the provider: the container's browser drops
 * the target, and every later action fails with tab_gone until something binds
 * a tab again. It is intermittent, so the only place it shows up today is a
 * test that fails once in a while on a machine nobody is watching.
 *
 * A read is retried after a rebind, and so is a navigation. A navigation asks
 * for a page with GET, so repeating it in a fresh tab either loads the page the
 * dead tab never showed or loads it again: nothing on the page happens twice.
 *
 * Every other write stays refused. A click or a fill that fails this way may
 * already have reached the page before the tab died, and running it twice is a
 * double click on a real button or a form submitted twice. Do not add an action
 * here without the same argument: what it does must be safe to ask for twice.
 */
const READ_ONLY_ACTIONS = new Set(['snapshot', 'evaluate', 'wait', 'tab_list']);
const NAVIGATION_ACTIONS = new Set(['navigate']);

export function tabGone(error: unknown): { lastUrl?: string } | undefined {
  if (!(error instanceof DaemonCommandError)) return undefined;
  // The daemon's own words live in detail; the message is the same always.
  const message = error.detail ?? error.message ?? '';
  if (!message.includes('tab_gone')) return undefined;
  const match = /last url (\S+?)\)/.exec(message);
  return { lastUrl: match?.[1] };
}

export function rebindAllowed(action: string): boolean {
  return READ_ONLY_ACTIONS.has(action) || NAVIGATION_ACTIONS.has(action);
}

/*
 * The daemon watches the tab it is driving. When the page stops answering it
 * gives up, replaces the tab itself, and says so in the error's data with the
 * target it now holds. Binding that target is the whole recovery: the page is
 * already open in the tab the daemon kept, so nothing has to be reopened.
 */
export function replacedTab(error: unknown): string | undefined {
  if (!(error instanceof DaemonCommandError)) return undefined;
  const data = error.data;
  if (!data || data.replaced !== true) return undefined;
  const target = data.newTargetId;
  return typeof target === 'string' && target.length > 0 ? target : undefined;
}

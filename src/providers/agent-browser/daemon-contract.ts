import { DaemonCommandError } from './screens.ts';
import { rebindAllowed } from './tab-recovery.ts';

/*
 * The daemon answers a command with `{success: false, error, data}`, and the
 * error string starts with the fault it hit. Every one of these has been seen or
 * is named by the binary itself; a new one lands here first, in one list, and
 * the code below says what the browser does about it.
 *
 * Before this file the faults were matched by substring in the middle of the
 * action path, so a new fault meant grepping for where the old ones were handled.
 */
export const daemonFaults = [
  'tab_gone',
  'page_wedged',
  'auth_expired',
  'credential_not_sendable',
  'request_signed',
  'rate_limited',
  'blocked',
  'write_applied',
  'address_refused',
] as const;

export type DaemonFault = (typeof daemonFaults)[number] | 'unknown';

/*
 * `rebind` means the browser can carry on: bind the target the daemon kept
 * (`bind`), or switch/open the last url (`lastUrl`) and run the action once more.
 * `refuse` means the action is over and its error goes to the caller unchanged.
 */
export type DaemonDecision =
  { kind: 'rebind'; lastUrl?: string; bind?: string } | { kind: 'refuse'; fault: DaemonFault };

export function daemonFault(error: unknown): DaemonFault {
  if (!(error instanceof DaemonCommandError)) return 'unknown';
  const detail = error.detail ?? '';
  return daemonFaults.find((fault) => detail.startsWith(fault + ':')) ?? 'unknown';
}

function lastUrl(error: DaemonCommandError): string | undefined {
  const match = /last url (\S+?)\)/.exec(error.detail ?? '');
  return match?.[1];
}

function keptTarget(error: DaemonCommandError): string | undefined {
  const data = error.data;
  if (!data || data.replaced !== true) return undefined;
  const target = data.newTargetId;
  return typeof target === 'string' && target.length > 0 ? target : undefined;
}

/*
 * One place that turns a daemon fault into what happens next.
 *
 * A dead tab is recoverable for a read or a navigation and for nothing else: a
 * click or a fill may already have reached the page, and asking twice is a
 * double click. A wedged page is recoverable only when the daemon says it
 * replaced the tab and names the one it kept, because then the page is already
 * open and binding it costs nothing. Everything else goes back to the caller.
 */
export function daemonDecision(action: string, error: unknown): DaemonDecision {
  const fault = daemonFault(error);
  if (fault === 'unknown' || !(error instanceof DaemonCommandError))
    return { kind: 'refuse', fault };
  if (fault === 'tab_gone')
    return rebindAllowed(action)
      ? { kind: 'rebind', lastUrl: lastUrl(error) }
      : { kind: 'refuse', fault };
  if (fault === 'page_wedged') {
    const bind = keptTarget(error);
    return bind && rebindAllowed(action) ? { kind: 'rebind', bind } : { kind: 'refuse', fault };
  }
  return { kind: 'refuse', fault };
}

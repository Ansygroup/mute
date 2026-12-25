/**
 * The account line on an approval card.
 *
 * Which account an action runs against is the kind of detail that makes a yes wrong, so the card
 * says it in every case. Four states, and each one is a different fact:
 *
 * - bound: the action runs against this account, named the way the model was told about it.
 * - several: more than one account of that kind is connected and none is pinned to this action, so
 *   the card says so with the count. That is a warning as much as a label.
 * - none: the action has no account at all - a shell command, a local file. Saying "Unknown" here
 *   would be a false alarm on every command, and a false alarm on every command teaches the owner to
 *   ignore the line.
 * - unknown: the surface could involve an account and this build cannot tell which - MCP servers and
 *   the browser. The line stays and says it does not know, because a missing line reads as "no
 *   account involved".
 */
export type AccountSubject =
  | { kind: 'bound'; service: string; name?: string; email?: string }
  | { kind: 'several'; service: string; count: number }
  | { kind: 'none' }
  | { kind: 'unknown' };

export function accountLine(subject: AccountSubject): string {
  switch (subject.kind) {
    case 'bound': {
      const who = subject.name?.trim() || subject.email?.trim();
      return who ? `${subject.service}, ${who}` : subject.service;
    }
    case 'several':
      return `Not chosen yet, ${subject.count} ${subject.service} accounts connected`;
    case 'none':
      return 'None';
    case 'unknown':
      return 'Unknown';
  }
}

/* The tools that act on this machine and touch no account at all. */
const localActions = new Set(['bash', 'read', 'write', 'edit', 'find', 'ls', 'codemode', 'files']);

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/**
 * What the card can say about the account, from what the approval recorded.
 *
 * A recorded account wins: it is the connection the action will actually run against. Without one
 * the answer is the family's, and a family that might involve an account says so rather than
 * claiming none.
 */
export function accountSubjectFor(
  action: string,
  details?: Record<string, unknown>,
): AccountSubject {
  const recorded = details?.account;
  if (recorded && typeof recorded === 'object') {
    /*
     * What the confirmation already recorded: `{name, identity}` from the connection the action
     * will execute against (src/server/approval-targets.ts), never the first account of a service.
     * A wrong account on the card is worse than Unknown, so nothing is guessed from the action name.
     */
    const account = recorded as Record<string, unknown>;
    const service = text(account.name) ?? text(account.service);
    const identity = text(account.identity) ?? text(account.email);
    const count = Number(account.count);
    if (service && Number.isInteger(count) && count > 1) return { kind: 'several', service, count };
    if (service) return { kind: 'bound', service, ...(identity ? { name: identity } : {}) };
  }
  if (localActions.has(action)) return { kind: 'none' };
  return { kind: 'unknown' };
}

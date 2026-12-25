/**
 * The account line on an approval card.
 *
 * Which account an action runs against is the kind of detail that makes a yes wrong, so the card
 * says it in every case. Three states, and each one is a different fact:
 *
 * - bound: the action runs against this account, named the way the model was told about it.
 * - none: the action has no account at all - Mute's own settings and records, a local file, the
 *   computer hand. Saying "Unknown" here would be a false alarm on every one of them, and a false
 *   alarm on every command teaches the owner to ignore the line.
 * - unknown: the surface could involve an account and this build cannot tell which - MCP servers,
 *   the private browser, the saved logins, and any family nobody has classified. The line stays and
 *   says it does not know, because a missing line reads as "no account involved".
 */
export type AccountSubject =
  | { kind: 'bound'; service: string; name?: string; email?: string }
  | { kind: 'none' }
  | { kind: 'unknown' };

export function accountLine(subject: AccountSubject): string {
  switch (subject.kind) {
    case 'bound': {
      const who = subject.name?.trim() || subject.email?.trim();
      return who ? `${subject.service}, ${who}` : subject.service;
    }
    case 'none':
      return 'None';
    case 'unknown':
      return 'Unknown';
  }
}

/*
 * The families that carry no account at all, named as the request sites name them: Mute's own
 * settings and records (NOD_schedule_create, NOD_memory_forget, NOD_limits_update,
 * NOD_notification_preferences_update, NOD_bug_report_send), the files on this machine
 * (LOCAL_FILES_*), and the computer hand (COMPUTER_*). The two NOD actions that do reach an account
 * - the private browser's signed-in sessions and the saved logins - are carved out by name.
 */
const accountless = /^(?:NOD_(?!browser$|vault_allow$)|LOCAL_FILES_|COMPUTER_)/;

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/**
 * What the card can say about the account, from what the approval recorded.
 *
 * A recorded account wins: it is the connection the action will actually run against. Without one
 * the answer is the family's, and a family nobody classified says it does not know rather than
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
    if (service) return { kind: 'bound', service, ...(identity ? { name: identity } : {}) };
  }
  if (accountless.test(action)) return { kind: 'none' };
  return { kind: 'unknown' };
}

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { accountLine, accountSubjectFor } from '../src/shared/account-label.ts';

// The three states of the account line, each one driven from an action a request site really
// raises. An action name no site passes ("bash") proves nothing about what the card says, which is
// how a state that cannot occur looked alive.

test('an action bound to one account names that account', () => {
  assert.equal(
    accountLine({ kind: 'bound', service: 'Gmail', email: 'ahmed@example.com' }),
    'Gmail, ahmed@example.com',
  );
  assert.equal(
    accountLine({ kind: 'bound', service: 'Slack', name: 'Ansygroup' }),
    'Slack, Ansygroup',
  );
  assert.equal(accountLine({ kind: 'bound', service: 'Gmail' }), 'Gmail');
});

// The families that carry no account: Mute's own settings and records, local files, the computer
// hand. These are the names the request sites pass, not tool names.
test('Mute’s own settings and local work say None, not Unknown', () => {
  for (const action of [
    'NOD_schedule_create',
    'NOD_schedule_update',
    'NOD_memory_forget',
    'NOD_memory_control',
    'NOD_limits_update',
    'NOD_notification_preferences_update',
    'NOD_bug_report_send',
    'NOD_read_source',
    'LOCAL_FILES_WRITE',
    'LOCAL_FILES_READ',
    'COMPUTER_ACT',
  ])
    assert.equal(accountLine(accountSubjectFor(action)), 'None', action);
});

// A surface that could involve an account, and any family nobody classified, say they do not know
// rather than claiming there is none.
test('a surface that could involve an account says Unknown rather than None', () => {
  for (const action of [
    'NOD_browser',
    'NOD_vault_allow',
    'CONNECTED_gmail_search',
    'CONNECTED_MCP_CALL',
    'mcp__notes__search',
    'an_action_added_tomorrow',
  ])
    assert.equal(accountLine(accountSubjectFor(action)), 'Unknown', action);
});

test('a recorded account wins over the family default', () => {
  assert.equal(
    accountLine(
      accountSubjectFor('CONNECTED_gmail_send', {
        account: { name: 'Gmail', identity: 'ahmed@example.com' },
      }),
    ),
    'Gmail, ahmed@example.com',
  );
  // The browser's card can be bound too: a recorded account beats the family that says Unknown.
  assert.equal(
    accountLine(
      accountSubjectFor('NOD_browser', { account: { name: 'Gmail', identity: 'a@b.c' } }),
    ),
    'Gmail, a@b.c',
  );
});

// Not behaviour: a regex over the call site, so removing the field is a red build rather than a
// silent regression. It is meant to be updated, never deleted, when that line is refactored: if it
// fails after a refactor, the refactor is correct and this assertion is stale.
test('the card still carries the account line', async () => {
  const presentation = await readFile(
    new URL('../src/server/action-presentation.ts', import.meta.url),
    'utf8',
  );
  assert.match(presentation, /accountLine\(accountSubjectFor\(action, details\)\)/);
});

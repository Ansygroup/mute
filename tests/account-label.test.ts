import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { accountLine, accountSubjectFor } from '../src/shared/account-label.ts';

// The four states of the account line, all four of them, because a field with four states and tests
// for two is how a card ends up saying Unknown on every shell command.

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

test('several accounts of one kind and none pinned says so, with the count', () => {
  assert.equal(
    accountLine({ kind: 'several', service: 'Gmail', count: 3 }),
    'Not chosen yet, 3 Gmail accounts connected',
  );
});

test('a shell command or a local file says None, not Unknown', () => {
  for (const action of ['bash', 'write', 'edit', 'ls'])
    assert.equal(accountLine(accountSubjectFor(action)), 'None', action);
});

test('a surface that could involve an account says Unknown rather than None', () => {
  for (const action of ['browser', 'computer', 'mcp__notes__search', 'CONNECTED_gmail_search'])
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
  assert.equal(
    accountLine(accountSubjectFor('bash', { account: { name: 'Gmail', count: 2 } })),
    'Not chosen yet, 2 Gmail accounts connected',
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

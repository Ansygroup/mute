import assert from 'node:assert/strict';
import test from 'node:test';

import { heldViewOf } from '../src/web/lib/held-view.ts';

/*
 * The read that threw before the account arrived.
 *
 * `account-settings.tsx` compared a held view's owner with `account.user.id` directly, so a render
 * before the account loaded threw on `user`. The fix is one optional chain, and the test is here
 * because a guard with no test is the next instrument that cannot see what it checks.
 */
test('an account that has not loaded yet has no held view, and does not throw', () => {
  const held = { ownerId: 'user-1', view: { search: 'rent' } };
  for (const account of [null, undefined, {}, { user: null }, { user: {} }])
    assert.equal(
      heldViewOf(held, account),
      undefined,
      `${JSON.stringify(account)} produced a held view`,
    );
});

test('a held view is shown only for the owner that holds it', () => {
  const held = { ownerId: 'user-1', view: { search: 'rent' } };
  assert.deepEqual(heldViewOf(held, { user: { id: 'user-1' } }), { search: 'rent' });
  assert.equal(heldViewOf(held, { user: { id: 'user-2' } }), undefined);
  assert.equal(heldViewOf(undefined, { user: { id: 'user-1' } }), undefined);
});

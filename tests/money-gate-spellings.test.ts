// The money gate has to recognise an action under either product prefix.
//
// Every money action in the tree is spelled NOD_ today and the rename to MUTE_ is landing, so the
// gate is one merge away from comparing a list of NOD_ names against a call that says MUTE_pay and
// answering "not money". The list itself is not the bug: the exact-string comparison is. These
// cases pin the five pairs that matter and one action that must stay outside the gate, because a
// comparison that is widened too far turns every action into money and a gate nobody can satisfy
// is a gate people route around.
import assert from 'node:assert/strict';
import test from 'node:test';
import { bareAction, isAnyOf, sameAction } from '../src/shared/action-spelling.ts';
import { moneyGate } from '../src/server/gates.ts';
import { matchPermissionRule } from '../src/server/permission-rules.ts';

test('the two spellings of an action are the same action', () => {
  assert.equal(sameAction('NOD_pay', 'MUTE_pay'), true);
  assert.equal(sameAction('NOD_pay', 'NOD_pay'), true);
  assert.equal(sameAction('NOD_pay', 'NOD_payment'), false);
  // A bare name is the same action: the gate fails closed rather than open on a spelling it
  // does not recognise.
  assert.equal(sameAction('MUTE_pay', 'pay'), true);
  assert.equal(bareAction('MUTE_vault_payment'), 'vault_payment');
  assert.equal(isAnyOf('MUTE_checkout', ['NOD_pay', 'NOD_checkout']), true);
  assert.equal(isAnyOf('MUTE_memory_save', ['NOD_pay', 'NOD_checkout']), false);
});

test('every money action is money under either spelling', () => {
  for (const name of ['pay', 'payment', 'checkout', 'purchase', 'vault_payment', 'voice_call']) {
    for (const action of [`NOD_${name}`, `MUTE_${name}`]) {
      assert.equal(moneyGate(action, {})?.gate, 'money', `${action} did not reach the money gate`);
    }
  }
});

test('an action named off the list still reaches the gate when its words say money', () => {
  for (const action of ['NOD_pay_invoice', 'MUTE_pay_invoice', 'NOD_checkout_cart', 'MUTE_buy_now'])
    assert.equal(moneyGate(action, {})?.gate, 'money', `${action} was not read as money`);
});

test('a non-money action is not money under either spelling', () => {
  for (const action of [
    'NOD_memory_save',
    'MUTE_memory_save',
    'NOD_read_source',
    'MUTE_read_source',
  ])
    assert.equal(moneyGate(action, {}), undefined, `${action} was called money`);
});

test('the browser card check follows the spelling too', () => {
  const typed = { typedOnPage: '4111 1111 1111 1111' };
  assert.equal(moneyGate('NOD_browser', typed)?.gate, 'money');
  assert.equal(moneyGate('MUTE_browser', typed)?.gate, 'money');
});

test('a standing allow rule cannot cover spending under either spelling', () => {
  const rule = (action: string) => [
    { id: 'rule-1', effect: 'allow' as const, action, qualifier: '', note: 'the owner said yes' },
  ];
  for (const action of ['NOD_pay', 'MUTE_pay', 'NOD_vault_payment', 'MUTE_vault_payment']) {
    assert.equal(
      matchPermissionRule(rule(action), action, {}),
      undefined,
      `${action} was covered by a standing allow rule`,
    );
  }
  // And the list is not widened past money: an ordinary action still matches its own rule.
  assert.equal(matchPermissionRule(rule('MUTE_read_source'), 'MUTE_read_source', {})?.id, 'rule-1');
});

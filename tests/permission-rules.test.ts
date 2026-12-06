import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowExcludedActions,
  canonicalArgs,
  createRuleSchema,
  matchPermissionRule,
  ruleBasisQuote,
  type ActivePermissionRule,
} from '../src/server/permission-rules.ts';

const rule = (over: Partial<ActivePermissionRule>): ActivePermissionRule => ({
  id: over.id ?? 'r1',
  effect: over.effect ?? 'allow',
  action: over.action ?? 'NOD_schedule_create',
  qualifier: over.qualifier ?? '',
  note: over.note ?? '',
});

test('canonicalArgs is stable across key order and case', () => {
  assert.equal(
    canonicalArgs({ B: 1, a: [{ D: 2, c: 3 }] }),
    canonicalArgs({ a: [{ c: 3, D: 2 }], B: 1 }),
  );
  assert.equal(canonicalArgs({ Title: 'Hello' }), '{"title":"hello"}');
});

test('matches exact action and any', () => {
  const rules = [rule({ id: 'a', action: 'NOD_browser' }), rule({ id: 'b', action: 'any' })];
  assert.equal(matchPermissionRule(rules, 'NOD_schedule_create', {})?.id, 'b');
  assert.equal(matchPermissionRule(rules, 'NOD_browser', {})?.id, 'a');
  assert.equal(matchPermissionRule([], 'NOD_browser', {}), undefined);
});

test('qualifier narrows the match to arguments containing it', () => {
  const rules = [rule({ qualifier: 'team@example.com' })];
  assert.ok(
    matchPermissionRule(rules, 'NOD_schedule_create', { title: 'sync with team@example.com' }),
  );
  assert.equal(matchPermissionRule(rules, 'NOD_schedule_create', { title: 'dentist' }), undefined);
});

test('qualifier matching ignores case and key order', () => {
  const rules = [rule({ qualifier: 'Weekly Review' })];
  assert.ok(matchPermissionRule(rules, 'NOD_schedule_create', { prompt: 'run the weekly review' }));
});

test('an ask rule wins over an allow rule for the same call', () => {
  const rules = [
    rule({ id: 'allow-all', effect: 'allow', action: 'any' }),
    rule({ id: 'ask-one', effect: 'ask', action: 'NOD_browser' }),
  ];
  assert.equal(matchPermissionRule(rules, 'NOD_browser', {})?.effect, 'ask');
  assert.equal(matchPermissionRule(rules, 'NOD_schedule_create', {})?.effect, 'allow');
});

test('allow never covers excluded actions, but ask still applies', () => {
  for (const action of allowExcludedActions) {
    assert.equal(
      matchPermissionRule([rule({ action: 'any' })], action, {}),
      undefined,
      `allow must not cover ${action}`,
    );
    assert.equal(
      matchPermissionRule([rule({ action: 'any', effect: 'ask' })], action, {})?.effect,
      'ask',
      `ask must still cover ${action}`,
    );
  }
});

test('allow never covers an action carrying an amount with a currency', () => {
  const matched = matchPermissionRule([rule({ action: 'any' })], 'NOD_browser', {
    step: 'pay',
    amount: 42,
    currency: 'USD',
  });
  assert.equal(matched, undefined);
});

test('allow never covers payment wording in the arguments', () => {
  const matched = matchPermissionRule([rule({ action: 'NOD_browser' })], 'NOD_browser', {
    command: 'click the Buy now button',
  });
  assert.equal(matched, undefined);
});

test('ruleBasisQuote prefers the owner note and falls back to a description', () => {
  assert.equal(
    ruleBasisQuote({ action: 'any', qualifier: '', note: 'My standing ok' }),
    'My standing ok',
  );
  assert.equal(
    ruleBasisQuote({ action: 'NOD_browser', qualifier: 'example.com', note: '' }),
    'Standing permission rule: NOD_browser when "example.com"',
  );
});

test('createRuleSchema validates input', () => {
  const parsed = createRuleSchema.parse({ effect: 'ask', action: ' any ' });
  assert.equal(parsed.effect, 'ask');
  assert.equal(parsed.action, 'any');
  assert.equal(parsed.qualifier, '');
  assert.equal(parsed.note, '');
  assert.equal(parsed.expiresAt, undefined);
  assert.throws(() => createRuleSchema.parse({ effect: 'sometimes', action: 'any' }));
  assert.throws(() => createRuleSchema.parse({ effect: 'allow', action: '' }));
  assert.throws(() => createRuleSchema.parse({ effect: 'allow', action: 'x'.repeat(201) }));
});

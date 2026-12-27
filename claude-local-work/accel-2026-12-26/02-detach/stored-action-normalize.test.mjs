// Synthetic-data tests for the original module beside this file.
// Run: node --test stored-action-normalize.test.mjs   (no repo code involved)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CANONICAL_ACTIONS,
  isLegacyStoredAction,
  normalizeRule,
  normalizeRules,
  normalizeStoredAction,
  storedActionMatches,
} from './stored-action-normalize.mjs';

test('every canonical action maps from its legacy name', () => {
  for (const action of CANONICAL_ACTIONS) {
    const legacy = 'NOD_' + action.slice('MUTE_'.length);
    assert.equal(normalizeStoredAction(legacy), action, legacy);
    assert.equal(normalizeStoredAction(action), action);
    assert.equal(isLegacyStoredAction(legacy), true);
    assert.equal(isLegacyStoredAction(action), false);
  }
});

test('the command action behind the qualifier guard survives the rename', () => {
  assert.equal(normalizeStoredAction('NOD_workspace_command'), 'MUTE_workspace_command');
  assert.equal(storedActionMatches('NOD_workspace_command', 'MUTE_workspace_command'), true);
});

test('prefix families map, including suffixes newer than the list', () => {
  assert.equal(normalizeStoredAction('NOD_memory_save'), 'MUTE_memory_save');
  assert.equal(normalizeStoredAction('NOD_schedule_archive'), 'MUTE_schedule_archive');
  // The bare prefix is itself a presentation-table key, so it maps too.
  assert.equal(normalizeStoredAction('NOD_memory_'), 'MUTE_memory_');
});

test('unknown legacy names fail closed: unchanged, matching nothing new', () => {
  assert.equal(normalizeStoredAction('NOD_delete_everything'), 'NOD_delete_everything');
  assert.equal(storedActionMatches('NOD_delete_everything', 'MUTE_delete_everything'), false);
  assert.equal(isLegacyStoredAction('NOD_delete_everything'), false);
});

test('env-style and malformed names are never rewritten', () => {
  for (const name of [
    'NOD_AUTH_TOKEN',
    'NOD_VAULT_KEY',
    'nod_workspace_command',
    'Nod_workspace_command',
    'NOD_workspace-command',
    'NOD_workspace command',
    'XNOD_workspace_command',
    'NOD_',
    '',
  ]) {
    assert.equal(normalizeStoredAction(name), name.trim(), name);
  }
});

test('any, whitespace, and non-strings pass through safely', () => {
  assert.equal(normalizeStoredAction('any'), 'any');
  assert.equal(normalizeStoredAction('  NOD_browser  '), 'MUTE_browser');
  assert.equal(normalizeStoredAction(null), null);
  assert.equal(normalizeStoredAction(undefined), undefined);
  assert.equal(normalizeStoredAction(42), 42);
  assert.equal(storedActionMatches('any', 'MUTE_pay'), true);
  assert.equal(storedActionMatches('NOD_browser', 'MUTE_pay'), false);
});

test('normalizeRule copies, never mutates', () => {
  const original = { id: 'r1', effect: 'allow', action: 'NOD_browser', qualifier: '' };
  const { rule, changed } = normalizeRule(original);
  assert.equal(changed, true);
  assert.equal(rule.action, 'MUTE_browser');
  assert.equal(original.action, 'NOD_browser');
  assert.equal(normalizeRule(rule).changed, false);
});

test('collision: ask beats allow after the rename, either order', () => {
  const allowOld = { id: 'a', effect: 'allow', action: 'NOD_browser', qualifier: '' };
  const askNew = { id: 'b', effect: 'ask', action: 'MUTE_browser', qualifier: '' };
  for (const input of [[allowOld, askNew], [askNew, allowOld]]) {
    const { rules, dropped } = normalizeRules(input);
    assert.equal(rules.length, 1);
    assert.equal(rules[0].effect, 'ask');
    assert.equal(dropped.length, 1);
  }
});

test('collision: same effect keeps first, reports the duplicate', () => {
  const first = { id: 'a', effect: 'allow', action: 'NOD_workspace_command', qualifier: 'ls' };
  const second = { id: 'b', effect: 'allow', action: 'MUTE_workspace_command', qualifier: 'ls' };
  const other = { id: 'c', effect: 'allow', action: 'MUTE_workspace_command', qualifier: 'pwd' };
  const { rules, changed, dropped } = normalizeRules([first, second, other]);
  assert.deepEqual(rules.map((r) => r.id), ['a', 'c']);
  assert.equal(changed, 1);
  assert.equal(dropped[0].reason, 'duplicate-after-rename');
  assert.equal(dropped[0].rule.id, 'b');
});

test('empty and malformed rule lists do not throw', () => {
  assert.deepEqual(normalizeRules([]), { rules: [], changed: 0, dropped: [] });
  assert.deepEqual(normalizeRules(undefined), { rules: [], changed: 0, dropped: [] });
  const { rules } = normalizeRules([null, { effect: 'allow' }]);
  assert.equal(rules.length, 2);
});

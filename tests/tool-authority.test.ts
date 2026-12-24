// The contract: what asks, what records, what may simply act. One test per rule, plus the coverage
// that makes a new tool visible instead of silently strict.

import assert from 'node:assert/strict';
import test from 'node:test';
import { toolClassifications } from '../src/shared/tool-classification.ts';
import {
  accountChangeTools,
  needsOwner,
  authorityOf,
  conversationTools,
  localStateTools,
  moneyTools,
  readOnlyTools,
  speaksForOwnerTools,
  toolSources,
  toolsWithoutAuthority,
  unclassifiedTools,
  type AuthorityTables,
} from '../src/shared/tool-authority.ts';

const catalog = Object.keys(toolClassifications);

test('a conversation tool never asks and is never recorded', () => {
  for (const tool of conversationTools)
    assert.deepEqual(
      authorityOf(tool),
      { mayAct: true, mustAsk: false, mustRecord: false, tables: ['conversation'] },
      tool,
    );
});

test('a local state tool records but does not ask', () => {
  for (const tool of localStateTools)
    assert.deepEqual(
      authorityOf(tool),
      { mayAct: true, mustAsk: false, mustRecord: true, tables: ['localState'] },
      tool,
    );
});

test('a tool in local state and in money asks', () => {
  const both: AuthorityTables = {
    money: ['x'],
    speaks: [],
    account: [],
    readOnly: [],
    conversation: [],
    localState: ['x'],
  };
  assert.deepEqual(authorityOf('x', both), {
    mayAct: false,
    mustAsk: true,
    mustRecord: true,
    tables: ['money', 'localState'],
  });
});

test('a tool in no table still asks', () => {
  for (const tool of ['a_tool_nobody_listed', '', 'toString'])
    assert.deepEqual(authorityOf(tool), {
      mayAct: false,
      mustAsk: true,
      mustRecord: true,
      tables: [],
    });
});

test('reading never asks and is never recorded', () => {
  for (const tool of readOnlyTools)
    assert.deepEqual(
      authorityOf(tool),
      { mayAct: true, mustAsk: false, mustRecord: false, tables: ['readOnly'] },
      tool,
    );
});

test('the general surfaces ask, whatever else claims them', () => {
  for (const tool of ['browser', 'computer', 'codemode', 'delegate', 'task']) {
    const authority = authorityOf(tool);
    assert.equal(authority.mustAsk, true, tool);
    assert.equal(authority.mayAct, false, tool);
    assert.equal(authority.mustRecord, true, tool);
  }
});

test('every catalog tool is in a table or named as unclassified', () => {
  assert.deepEqual(
    toolsWithoutAuthority(catalog).sort(),
    [...unclassifiedTools].sort(),
    `tools no table names: ${toolsWithoutAuthority(catalog).join(', ')}`,
  );
  const named = [
    ...moneyTools,
    ...speaksForOwnerTools,
    ...accountChangeTools,
    ...readOnlyTools,
    ...conversationTools,
    ...localStateTools,
    ...unclassifiedTools,
  ];
  for (const tool of named) assert.ok(catalog.includes(tool), `${tool} is in the catalog`);
  for (const tool of catalog) assert.ok(toolSources[tool], `${tool} cites a definition`);
});

test('the tables do not contradict each other', () => {
  // The read-only exemption is the only one that can be overruled, and it is overruled by asking.
  for (const tool of readOnlyTools)
    for (const strict of [moneyTools, speaksForOwnerTools, accountChangeTools])
      assert.equal(strict.includes(tool), false, `${tool} is both read-only and strict`);
  // A conversation tool that could reach outside the chat is not a conversation tool.
  for (const tool of conversationTools)
    for (const strict of [moneyTools, speaksForOwnerTools, accountChangeTools])
      assert.equal(strict.includes(tool), false, `${tool} is both conversation-only and strict`);
  assert.ok(readOnlyTools.length <= 10, `${readOnlyTools.length} read-only tools`);
});

test('the tools that decide the questions are where a reader expects them', () => {
  assert.equal(authorityOf('pay').mustAsk, true);
  assert.equal(authorityOf('send_message').mustAsk, true);
  assert.equal(authorityOf('react_to_message').mustAsk, true);
  assert.equal(authorityOf('sign_in').mustAsk, true);
  assert.equal(authorityOf('memory').mustRecord, true);
  assert.equal(authorityOf('memory').mustAsk, false);
  assert.equal(authorityOf('read_source').mustAsk, false);
});

test('the tables can add a question and can never remove one', () => {
  // The strict side asks even when the action's own check let it through.
  assert.equal(needsOwner(false, 'pay'), true);
  assert.equal(needsOwner(false, 'browser'), true);
  assert.equal(needsOwner(false, 'send_message'), true);
  // An action that check already refused still asks, whatever the tables say.
  assert.equal(needsOwner(true, 'ask_user'), true);
  assert.equal(needsOwner(true, 'memory'), true);
  assert.equal(needsOwner(true, undefined), true);
  // The tables never soften: the tools that need no question keep the caller's own answer.
  assert.equal(needsOwner(false, 'ask_user'), false);
  assert.equal(needsOwner(false, 'memory'), false);
  assert.equal(needsOwner(false, 'read_source'), false);
  // A tool that is not named leaves the decision where it was.
  assert.equal(needsOwner(false, undefined), false);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { CodingDelegation } from '../src/ports/coding-cli.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools } from '../src/runtime/tools.ts';

const outcome = {
  implementer: 'claude' as const,
  exitCode: 0,
  finalMessage: 'done',
  durationMs: 5,
  touchedFiles: ['added.txt'],
  diff: '+hello',
  commitDetected: false,
  readOnlyViolation: null,
  timedOut: false,
};

function fakeDelegation(calls: string[], landError?: Error): CodingDelegation {
  return {
    run: async (input) => {
      calls.push(`run:${input.repo}:${input.implementer}:${String(input.readOnly)}`);
      return { outcome, worktree: '/tmp/worktree', gates: [], passed: true, kept: true };
    },
    land: async (input) => {
      calls.push(`land:${input.worktree}`);
      if (landError) throw landError;
      return { commit: 'a'.repeat(40), branch: 'mute/delegate-1' };
    },
  };
}

function turnWith(
  delegation: CodingDelegation | undefined,
  resumed: boolean,
  pauses: Array<{ reason: string; message?: string }>,
): Turn {
  const context = {
    threadId: 'thread',
    turnId: 'turn',
    sessionId: 'session',
    prompt: 'add a file',
    resumed,
    codingDelegation: delegation,
  } as unknown as RuntimeContext;
  const pause: Turn['pause'] = async (reason, message) => {
    pauses.push({ reason, message });
    return true;
  };
  const confirm: Turn['confirm'] = async (result) => result;
  return {
    context,
    computer: {} as Turn['computer'],
    execution: {} as Turn['execution'],
    reply: async () => ({ delivered: true, presentation: 'none' as const }),
    pause,
    confirm,
    visited: () => {},
  } as unknown as Turn;
}

function tools(turn: Turn) {
  return muteTools(turn);
}

test('delegate_code runs in a worktree and never lands', async () => {
  const calls: string[] = [];
  const found = tools(turnWith(fakeDelegation(calls), false, [])).find(
    (tool) => tool.name === 'delegate_code',
  );
  assert.ok(found, 'delegate_code is offered when delegation is available');
  const result = (await found.execute({
    repo: '/repo',
    brief: 'add a file',
    implementer: 'claude',
  })) as Record<string, unknown>;
  assert.deepEqual(calls, ['run:/repo:claude:false']);
  assert.equal(result.passed, true);
  assert.deepEqual(result.touchedFiles, ['added.txt']);
  assert.equal(result.worktree, '/tmp/worktree');
});

test('delegate_land asks the owner first and commits nothing on that call', async () => {
  const calls: string[] = [];
  const pauses: Array<{ reason: string; message?: string }> = [];
  const found = tools(turnWith(fakeDelegation(calls), false, pauses)).find(
    (tool) => tool.name === 'delegate_land',
  );
  assert.ok(found);
  const result = (await found.execute({ worktree: '/tmp/worktree', message: 'add a file' })) as
    Record<string, unknown> | undefined;
  assert.deepEqual(
    pauses.map((entry) => entry.reason),
    ['approval'],
  );
  assert.match(String(pauses[0]?.message), /Nothing is pushed/);
  assert.equal(result?.pending, true);
  assert.deepEqual(calls, [], 'nothing is committed before the owner answers');
});

test('delegate_land commits only after the owner approved', async () => {
  const calls: string[] = [];
  const found = tools(turnWith(fakeDelegation(calls), true, [])).find(
    (tool) => tool.name === 'delegate_land',
  );
  assert.ok(found);
  const result = (await found.execute({
    worktree: '/tmp/worktree',
    message: 'add a file',
  })) as Record<string, unknown>;
  assert.deepEqual(calls, ['land:/tmp/worktree']);
  assert.equal(result.branch, 'mute/delegate-1');
  assert.equal(result.pushed, false);
});

test('a commit that fails after approval reports the failure and claims nothing', async () => {
  const calls: string[] = [];
  const found = tools(
    turnWith(
      fakeDelegation(calls, new Error('The reviewed changes could not be committed.')),
      true,
      [],
    ),
  ).find((tool) => tool.name === 'delegate_land');
  assert.ok(found);
  await assert.rejects(
    () => found.execute({ worktree: '/tmp/worktree', message: 'add a file' }),
    /could not be committed/,
  );
  assert.deepEqual(calls, ['land:/tmp/worktree']);
});

test('the delegation tools are absent when the runtime has no delegation', () => {
  const names = tools(turnWith(undefined, false, [])).map((tool) => tool.name);
  assert.equal(names.includes('delegate_code'), false);
  assert.equal(names.includes('delegate_land'), false);
});

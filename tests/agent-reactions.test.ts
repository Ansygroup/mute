import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools } from '../src/runtime/tools.ts';
import { bareConfirmationAnswer } from '../src/server/owner-instructions.ts';

const ownerMessage = '11111111-2222-3333-4444-555555555555';

function turnWith(
  options: {
    background?: boolean;
    reactToMessage?: (messageId: string, reaction: string | null) => Promise<unknown>;
  },
  calls: string[] = [],
): Turn {
  const context = {
    threadId: 'thread',
    turnId: 'turn',
    sessionId: 'session',
    prompt: 'quick note',
    background: options.background ?? false,
    reactToMessage: options.reactToMessage
      ? async (messageId: string, reaction: string | null) => {
          calls.push(`react:${messageId}:${String(reaction)}`);
          return options.reactToMessage!(messageId, reaction);
        }
      : undefined,
  } as unknown as RuntimeContext;
  const pause: Turn['pause'] = async (reason, message) => {
    calls.push(`pause:${reason}:${String(message)}`);
    return true;
  };
  const confirm: Turn['confirm'] = async (result) => {
    calls.push('confirm');
    return result;
  };
  return {
    context,
    computer: {} as Turn['computer'],
    execution: {} as Turn['execution'],
    reply: async () => {
      calls.push('reply');
      return { delivered: true, presentation: 'none' as const };
    },
    pause,
    confirm,
    visited: () => {},
  } as unknown as Turn;
}

function reactTool(turn: Turn) {
  const found = muteTools(turn).find((tool) => tool.name === 'react_to_message');
  assert.ok(found, 'react_to_message is offered to the model');
  return found;
}

test('react_to_message refuses anything that is not exactly one emoji', async () => {
  const calls: string[] = [];
  const tool = reactTool(turnWith({ reactToMessage: async () => ({ status: 'updated' }) }, calls));
  await assert.rejects(
    tool.execute({ messageId: ownerMessage, reaction: 'noted' }),
    /Choose one emoji reaction/,
  );
  await assert.rejects(
    tool.execute({ messageId: ownerMessage, reaction: '👍👍' }),
    /Choose one emoji reaction/,
  );
  assert.deepEqual(calls, [], 'a rejected emoji never reaches the reaction service');
});

test('react_to_message is unavailable outside a live owner conversation', async () => {
  const calls: string[] = [];
  const tool = reactTool(
    turnWith({ background: true, reactToMessage: async () => ({ status: 'updated' }) }, calls),
  );
  assert.deepEqual(await tool.execute({ messageId: ownerMessage, reaction: '👍' }), {
    status: 'skipped',
    reason: 'unavailable',
    message: 'Reactions are only available in the conversation.',
  });
  assert.deepEqual(calls, [], 'a background turn never touches the reaction service');
});

test('react_to_message passes the owner message and the emoji through unchanged', async () => {
  const calls: string[] = [];
  const tool = reactTool(turnWith({ reactToMessage: async () => ({ status: 'updated' }) }, calls));
  assert.deepEqual(await tool.execute({ messageId: ownerMessage, reaction: '👍' }), {
    status: 'updated',
  });
  assert.deepEqual(calls, [`react:${ownerMessage}:👍`]);
});

test('react_to_message removes a reaction when the emoji is null', async () => {
  const calls: string[] = [];
  const tool = reactTool(turnWith({ reactToMessage: async () => ({ status: 'updated' }) }, calls));
  assert.deepEqual(await tool.execute({ messageId: ownerMessage, reaction: null }), {
    status: 'updated',
  });
  assert.deepEqual(calls, [`react:${ownerMessage}:null`]);
});

test('a reaction never reaches an approval, a question or a reply', async () => {
  const calls: string[] = [];
  const tool = reactTool(turnWith({ reactToMessage: async () => ({ status: 'updated' }) }, calls));
  const result = (await tool.execute({ messageId: ownerMessage, reaction: '👍' })) as Record<
    string,
    unknown
  >;
  assert.deepEqual(
    calls,
    [`react:${ownerMessage}:👍`],
    'the reaction touches the reaction service only',
  );
  assert.deepEqual(
    Object.keys(result).sort(),
    ['status'],
    'the tool answers with a status and carries no approval, confirmation or grant',
  );
});

test('an emoji-only owner message counts as a bare confirmation, never as an instruction', () => {
  assert.equal(bareConfirmationAnswer('👍'), true);
  assert.equal(bareConfirmationAnswer('👌'), true);
  assert.equal(bareConfirmationAnswer('yes'), true);
  assert.equal(bareConfirmationAnswer('👍 book the flight'), false);
  assert.equal(bareConfirmationAnswer('book the flight'), false);
});

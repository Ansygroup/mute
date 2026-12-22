import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { createReplyGate, ReplyNotVerified } from '../src/server/reply-gate.ts';
import { muteTools } from '../src/runtime/tools.ts';

/*
 * The reply gate has to be reachable from the path a message actually leaves by. It is imported in
 * the server and, until this test, never called: a protection nothing calls reads like protection
 * that exists. Here send_message runs a real gate, so removing the call makes these fail.
 */
function turnWithGate(sent: string[]) {
  const gate = createReplyGate();
  const context = { threadId: 'thread', turnId: 'turn', sessionId: 'session', prompt: 'status' };
  const turn = {
    context: context as unknown as RuntimeContext,
    computer: {} as Turn['computer'],
    execution: {} as Turn['execution'],
    reply: async (body: string) => {
      sent.push(body);
      return { delivered: true, presentation: 'none' as const };
    },
    pause: async () => true,
    confirm: async (result: unknown) => result,
    evidence: () => [{ source: 'github', id: '1', version: 'done' }],
    claims: () => [],
    checkReply: (text: string) => {
      try {
        return gate.check(text, true, true);
      } catch (error) {
        if (error instanceof ReplyNotVerified) throw new Error(error.feedback);
        throw error;
      }
    },
    visited: () => {},
  } as unknown as Turn;
  return { turn, gate };
}

async function send(turn: Turn, text: string) {
  const tool = muteTools(turn).find((candidate) => candidate.name === 'send_message');
  assert.ok(tool, 'send_message is offered');
  return tool.execute({ text });
}

const report = [
  '- main is green',
  '- #242 landed',
  '- #243 landed',
  '- #244 landed',
  '- the next check starts on the merge',
].join('\n');
const sameShape = [
  '- the failing job is the browser suite',
  '- it failed once before',
  '- the rebind is in place now',
  '- the next run decides',
  '- nothing else is open',
].join('\n');

test('a second message in the same shape is refused by the gate the send path runs', async () => {
  const sent: string[] = [];
  const { turn } = turnWithGate(sent);
  await send(turn, report);
  await assert.rejects(send(turn, sameShape), /repeats the shape of the one before it/);
  assert.deepEqual(sent, [report], 'only the first message left');
});

test('a finished claim is refused when the gate recorded no result this turn', async () => {
  const sent: string[] = [];
  const { turn } = turnWithGate(sent);
  await assert.rejects(
    send(turn, 'The three pull requests are merged and main is green.'),
    /recorded no result to prove it/,
  );
  assert.deepEqual(sent, []);
});

test('the same claim goes out once a result was recorded with the gate', async () => {
  const sent: string[] = [];
  const { turn, gate } = turnWithGate(sent);
  gate.record('github', { merged: true, sha: 'd00a9984' });
  await send(turn, 'The three pull requests are merged and main is green.');
  assert.deepEqual(sent, ['The three pull requests are merged and main is green.']);
});

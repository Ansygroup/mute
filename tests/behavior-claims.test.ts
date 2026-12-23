import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools } from '../src/runtime/tools.ts';

/*
 * Behaviour 3: every claim has a source. A sentence about an outside condition (a price, a licence,
 * a policy) has to carry the address it was read from and the time it was read, and the refusal has
 * to happen where the message leaves, not only in the rule function. These tests drive the real
 * send_message tool, so a rule that stops being wired fails here.
 */
const claim = "Piper's licence is MIT, so we can ship it.";

function turnThatSends(sent: string[]): Turn {
  const context = { threadId: 'thread', turnId: 'turn', sessionId: 'session', prompt: claim };
  return {
    context: context as unknown as RuntimeContext,
    computer: {} as Turn['computer'],
    execution: {} as Turn['execution'],
    reply: async (body: string) => {
      sent.push(body);
      return { delivered: true, presentation: 'none' as const };
    },
    pause: async () => true,
    confirm: async (result: unknown) => result,
    visited: () => {},
  } as unknown as Turn;
}

async function send(turn: Turn, args: Record<string, unknown>) {
  const tool = muteTools(turn).find((candidate) => candidate.name === 'send_message');
  assert.ok(tool, 'send_message is offered');
  return tool.execute({ text: claim, ...args });
}

test('a condition with no source read behind it is refused at the send boundary', async () => {
  const sent: string[] = [];
  await assert.rejects(send(turnThatSends(sent), {}), /read from that source/);
  assert.deepEqual(sent, [], 'nothing leaves when the claim carries no source');
});

test('the same sentence goes out once the condition carries where it was read', async () => {
  const sent: string[] = [];
  const result = (await send(turnThatSends(sent), {
    conditions: [
      { url: 'https://github.com/piper/piper', condition: 'MIT', readAt: '2026-12-06T00:00:00Z' },
    ],
  })) as Record<string, unknown>;
  assert.deepEqual(sent, [claim]);
  assert.equal(result.delivered, true);
});

test('a condition read from an address that is not https is refused', async () => {
  const sent: string[] = [];
  await assert.rejects(
    send(turnThatSends(sent), {
      conditions: [{ url: 'piper.dev', condition: 'MIT', readAt: '2026-12-06T00:00:00Z' }],
    }),
    /https address/,
  );
  assert.deepEqual(sent, []);
});

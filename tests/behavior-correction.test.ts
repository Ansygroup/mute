import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import type { Claim } from '../src/shared/corrections.ts';
import type { OutputEvidence } from '../src/shared/output-rules.ts';
import { muteTools } from '../src/runtime/tools.ts';

/*
 * Behaviour 5: it corrects itself. When a later result supersedes the evidence behind a claim the
 * thread already made, the message that goes out has to carry the correction sentence: what
 * changed, and both versions. A turn that quietly moves on is refused at the send path.
 */
const correction = 'Correction: github 293 was d1 and is now d2.';
const earlier: Claim[] = [
  { text: '#293 is merged.', evidence: [{ source: 'github', id: '293', version: 'd1' }] },
];
const now: OutputEvidence[] = [{ source: 'github', id: '293', version: 'd2' }];

function turnWith(claims: Claim[], evidence: OutputEvidence[], sent: string[]): Turn {
  const context = { threadId: 'thread', turnId: 'turn', sessionId: 'session', prompt: 'check 293' };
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
    evidence: () => evidence,
    claims: () => claims,
    visited: () => {},
  } as unknown as Turn;
}

async function send(turn: Turn, text: string) {
  const tool = muteTools(turn).find((candidate) => candidate.name === 'send_message');
  assert.ok(tool, 'send_message is offered');
  return tool.execute({ text });
}

test('a message that moves past a superseded claim is refused', async () => {
  const sent: string[] = [];
  await assert.rejects(
    send(turnWith(earlier, now, sent), 'Next I will look at #294.'),
    (error: unknown) => String((error as Error).message).includes(correction),
  );
  assert.deepEqual(sent, [], 'nothing leaves without the correction');
});

test('the same message goes out once it carries the correction sentence', async () => {
  const sent: string[] = [];
  const text = `${correction} Next I will look at #294.`;
  const result = (await send(turnWith(earlier, now, sent), text)) as Record<string, unknown>;
  assert.deepEqual(sent, [text]);
  assert.equal(result.delivered, true);
});

test('a claim whose evidence has not changed needs no correction', async () => {
  const sent: string[] = [];
  const same: OutputEvidence[] = [{ source: 'github', id: '293', version: 'd1' }];
  await send(turnWith(earlier, same, sent), 'Next I will look at #294.');
  assert.deepEqual(sent, ['Next I will look at #294.']);
});

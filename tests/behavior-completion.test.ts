import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import type { OutputEvidence } from '../src/shared/output-rules.ts';
import { muteTools } from '../src/runtime/tools.ts';

/*
 * Behaviour 7: it checks before it says done. A message that says something is finished has to
 * carry what this turn produced, and the refusal has to happen on the send path, not in a rule
 * function nothing calls. These tests drive the real send_message tool with a turn that either
 * recorded a result or did not.
 */
const claim = 'The three pull requests are merged and main is green.';

function turnWithEvidence(evidence: OutputEvidence[], sent: string[]): Turn {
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
    evidence: () => evidence,
    visited: () => {},
  } as unknown as Turn;
}

async function send(turn: Turn, text = claim) {
  const tool = muteTools(turn).find((candidate) => candidate.name === 'send_message');
  assert.ok(tool, 'send_message is offered');
  return tool.execute({ text });
}

test('a finished claim with nothing recorded this turn is refused at the send path', async () => {
  const sent: string[] = [];
  await assert.rejects(send(turnWithEvidence([], sent)), /needs the evidence that produced it/);
  assert.deepEqual(sent, [], 'nothing leaves when the claim has no result behind it');
});

test('the same claim goes out once the turn recorded what it produced', async () => {
  const sent: string[] = [];
  const evidence = [{ source: 'github', id: '47727188818', version: 'd00a9984' }];
  const result = (await send(turnWithEvidence(evidence, sent))) as Record<string, unknown>;
  assert.deepEqual(sent, [claim]);
  assert.equal(result.delivered, true);
});

test('a message that claims nothing is not held to evidence', async () => {
  const sent: string[] = [];
  await send(turnWithEvidence([], sent), 'The failing job is the browser suite.');
  assert.deepEqual(sent, ['The failing job is the browser suite.']);
});

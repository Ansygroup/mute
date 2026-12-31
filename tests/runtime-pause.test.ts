import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Type } from '@sinclair/typebox';
import { createAgentSession } from '@earendil-works/pi-coding-agent';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import type { RuntimeContext } from '../src/ports/agent.ts';
import { createPiAgent } from '../src/providers/pi/index.ts';
import { createAgentRuntime } from '../src/runtime/index.ts';
import type { MuteTool } from '../src/runtime/tools.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { fakeComputer, fakeWorkspace } from './runtime-fixtures.ts';

/*
 * The pause guard, end to end.
 *
 * Deferral exists for the pick-a-choice question: its card is raised after the step that sent it.
 * An approval that asks for the same treatment must not get it, because holding it back would let
 * the rest of the step keep acting after the owner was asked. The two cases below are that promise
 * in both directions, driven through a real turn rather than the guard's return value.
 */

type Asked = { order: string[] };

/** A tool that pauses with a deferral request, the way the pick question does. */
function pauseTool(turn: Turn, reason: 'approval' | 'question', seen: Asked): MuteTool {
  return {
    name: `pause_${reason}`,
    description: `Pause the turn for ${reason}.`,
    eager: true,
    parameters: Type.Object({}),
    async execute() {
      seen.order.push(`pause:${reason}`);
      await turn.pause(
        reason,
        reason === 'question' ? 'Which one?' : 'Approve this?',
        reason === 'question'
          ? { options: [{ id: randomUUID(), label: 'One' }], multiple: false }
          : undefined,
        { deferred: true },
      );
      return 'asked';
    },
  };
}

/** A second tool in the same step, so a batch that stops early is visible. */
function markerTool(seen: Asked): MuteTool {
  return {
    name: 'marker',
    description: 'Marks that the batch reached its second tool.',
    eager: true,
    parameters: Type.Object({}),
    async execute() {
      seen.order.push('marker');
      return 'marked';
    },
  };
}

function context(directory: string): RuntimeContext {
  return {
    threadId: 'fixture',
    sessionId: 'fixture',
    turnId: randomUUID(),
    workspacePath: directory,
    prompt: 'Ask the owner.',
    history: [],
    attachments: [],
    signal: new AbortController().signal,
    emit: async () => {},
    delta: () => {},
    reply: async () => {},
    publish: async (path: string) => ({
      id: 'fixture',
      name: path,
      mimeType: 'text/plain',
      size: 1,
      url: '/api/artifacts/fixture',
    }),
    requestCredential: async () => ({ filled: true }),
    integration: async () => ({}),
    manage: async () => ({}),
  } as RuntimeContext;
}

async function runTurn(
  t: TestContext,
  reason: 'approval' | 'question',
  seen: Asked,
  injected?: (turn: Turn) => MuteTool[],
) {
  const directory = await mkdtemp(join(tmpdir(), 'mute-pause-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let round = 0;
  const runtime = createAgentRuntime({
    agent: createPiAgent({
      provider: 'openai',
      apiKey: 'fixture-key',
      sessionRoot: join(directory, 'sessions'),
      createSession: async (options) => {
        const result = await createAgentSession(options);
        result.session.agent.streamFunction = (_model, request) => {
          round += 1;
          const first = round === 1;
          const content = first
            ? [
                {
                  type: 'toolCall' as const,
                  id: 'call-pause',
                  name: `pause_${reason}`,
                  arguments: {},
                },
                { type: 'toolCall' as const, id: 'call-marker', name: 'marker', arguments: {} },
              ]
            : 'Done.';
          const message = fauxAssistantMessage(content as never, {
            stopReason: first ? 'toolUse' : 'stop',
          });
          const stream = createAssistantMessageEventStream();
          stream.push({ type: 'start', partial: message });
          stream.push({ type: 'done', reason: first ? 'toolUse' : 'stop', message });
          return stream;
        };
        return result;
      },
    }),
    computer: fakeComputer(),
    workspace: fakeWorkspace(),
    ...(injected ? { tools: injected } : {}),
  });
  t.after(() => runtime.dispose());
  const result = await runtime.runTurn(context(directory));
  return result as unknown as { status: string; waitingFor?: string };
}

test('an approval that asks to be deferred is committed, so the step stops there', async (t) => {
  const seen: Asked = { order: [] };
  const result = await runTurn(t, 'approval', seen, (turn) => [
    pauseTool(turn, 'approval', seen),
    markerTool(seen),
  ]);
  assert.equal(result.status, 'waiting_user');
  assert.equal(result.waitingFor, 'approval');
  assert.deepEqual(seen.order, ['pause:approval']);
});

test('a question that asks to be deferred finishes its step and is raised at the boundary', async (t) => {
  const seen: Asked = { order: [] };
  const result = await runTurn(t, 'question', seen, (turn) => [
    pauseTool(turn, 'question', seen),
    markerTool(seen),
  ]);
  assert.equal(result.status, 'waiting_user');
  assert.equal(result.waitingFor, 'question');
  assert.deepEqual(
    seen.order,
    ['pause:question', 'marker'],
    'the step must finish before the question is raised',
  );
});

test('with nothing injected the turn runs as it always did', async (t) => {
  const seen: Asked = { order: [] };
  const result = await runTurn(t, 'approval', seen, undefined);
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(seen.order, [], 'an injected tool name is not in the product list on its own');
});

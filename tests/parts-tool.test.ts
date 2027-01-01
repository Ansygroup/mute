import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import { runParts, type PartsRun } from '../src/runtime/parts.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools } from '../src/runtime/tools.ts';
import type { PartsPlan } from '../src/shared/parts-plan.ts';

/**
 * The tool reaches its effect: the plan the model writes is the plan the runner runs, and what the
 * runner answers is what the tool returns. A registry test that only checks the tool is offered
 * would pass while the binding dropped the plan on the floor.
 */
function turnWith(seen: PartsPlan[], run?: (plan: PartsPlan) => Promise<PartsRun>): Turn {
  const context = {
    threadId: 'thread',
    turnId: 'turn',
    sessionId: 'session',
    prompt: 'compare three venues',
    resumed: false,
  } as unknown as RuntimeContext;
  return {
    context,
    computer: {} as Turn['computer'],
    execution: {} as Turn['execution'],
    reply: async () => ({ delivered: true, presentation: 'none' as const }),
    pause: async () => true,
    // The object is cast to Turn, so the compiler cannot read these two from the interface: the
    // annotations are Turn's own types, written out where the cast hides them.
    confirm: async (result: unknown) => result,
    visited: () => {},
    parts: async (plan: PartsPlan) => {
      seen.push(plan);
      if (run) return run(plan);
      return runParts({
        plan,
        runPart: async (part) => ({
          status: 'done',
          text: `${part.id} done`,
          agent: `agent-${part.id}`,
        }),
        runMerge: async () => ({ status: 'done', text: 'one answer', agent: 'agent-merge' }),
      });
    },
  } as unknown as Turn;
}

test('the parts tool runs the plan the model wrote and returns the merged result', async () => {
  const seen: PartsPlan[] = [];
  const found = muteTools(turnWith(seen)).find((tool) => tool.name === 'parts');
  assert.ok(found, 'the parts tool is offered when the turn can run parts');
  const result = (await found.execute({
    request: 'Compare three venues and book the best one.',
    parts: [
      { id: 'one', title: 'First venue', instruction: 'Look at the first venue.' },
      { id: 'two', title: 'Second venue', instruction: 'Look at the second venue.' },
    ],
    merge: { title: 'Merge', instruction: 'Pick one.' },
  })) as PartsRun;
  assert.equal(seen.length, 1);
  // A part with no `needs` can start immediately; the binding fills the empty list rather than
  // leaving the runner to read a missing field.
  assert.deepEqual(
    seen[0]!.parts.map((part) => [part.id, part.needs]),
    [
      ['one', []],
      ['two', []],
    ],
  );
  assert.equal(result.merged.text, 'one answer');
  assert.deepEqual(
    result.records.map((record) => [record.id, record.status, record.agent]),
    [
      ['one', 'done', 'agent-one'],
      ['two', 'done', 'agent-two'],
    ],
  );
});

test('a plan with a dependency is refused before any part runs', async () => {
  const seen: PartsPlan[] = [];
  let parts = 0;
  const found = muteTools(
    turnWith(seen, (plan) =>
      runParts({
        plan,
        runPart: async () => {
          parts += 1;
          return { status: 'done', text: 'found' };
        },
        runMerge: async () => ({ status: 'done', text: 'merged' }),
      }),
    ),
  ).find((tool) => tool.name === 'parts');
  assert.ok(found);
  await assert.rejects(
    found.execute({
      request: 'Two things that wait on each other.',
      parts: [
        { id: 'a', title: 'A', instruction: 'A.', needs: ['b'] },
        { id: 'b', title: 'B', instruction: 'B.', needs: ['a'] },
      ],
      merge: { title: 'Merge', instruction: 'Pick one.' },
    }),
    /cycle/,
  );
  assert.equal(parts, 0, 'a part ran for a plan that cannot be ordered');
});

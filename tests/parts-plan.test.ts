import assert from 'node:assert/strict';
import test from 'node:test';
import {
  maxPlanParts,
  mergePrompt,
  partPrompt,
  planWaves,
  type PartsPlan,
} from '../src/shared/parts-plan.ts';

function plan(overrides: Partial<PartsPlan> = {}): PartsPlan {
  return {
    request: 'Compare three venues and book the best one.',
    facts: ['The owner is in Cairo.', 'Budget is 2000 EGP.'],
    parts: [
      { id: 'one', title: 'First venue', instruction: 'Look at the first venue.', needs: [] },
      { id: 'two', title: 'Second venue', instruction: 'Look at the second venue.', needs: [] },
    ],
    merge: { title: 'Merge', instruction: 'Pick one venue and say why.' },
    ...overrides,
  };
}

test('independent parts share one wave, so they can run at the same time', () => {
  assert.deepEqual(
    planWaves(plan()).map((wave) => wave.map((part) => part.id)),
    [['one', 'two']],
  );
});

test('a part that needs another waits for it, whatever order the plan lists them in', () => {
  const waves = planWaves(
    plan({
      parts: [
        { id: 'book', title: 'Book', instruction: 'Book it.', needs: ['pick'] },
        { id: 'pick', title: 'Pick', instruction: 'Pick one.', needs: [] },
        { id: 'look', title: 'Look', instruction: 'Look around.', needs: [] },
      ],
    }),
  );
  assert.deepEqual(
    waves.map((wave) => wave.map((part) => part.id)),
    [['pick', 'look'], ['book']],
  );
});

test('a plan whose parts wait on each other in a cycle is refused, not run in some order', () => {
  assert.throws(
    () =>
      planWaves(
        plan({
          parts: [
            { id: 'a', title: 'A', instruction: 'A.', needs: ['b'] },
            { id: 'b', title: 'B', instruction: 'B.', needs: ['a'] },
          ],
        }),
      ),
    /cycle/,
  );
});

test('a need that names no part is refused, so no part runs against a result that never comes', () => {
  assert.throws(
    () =>
      planWaves(plan({ parts: [{ id: 'a', title: 'A', instruction: 'A.', needs: ['ghost'] }] })),
    /not a part of this plan/,
  );
});

test('more parts than this deployment runs at once is refused with the number', () => {
  const parts = Array.from({ length: maxPlanParts + 1 }, (_, index) => ({
    id: `p${index}`,
    title: `Part ${index}`,
    instruction: 'Do it.',
    needs: [],
  }));
  assert.throws(() => planWaves(plan({ parts })), new RegExp(`at most ${maxPlanParts} parts`));
});

test('two parts cannot share an id, because their results could not be told apart', () => {
  assert.throws(
    () =>
      planWaves(
        plan({
          parts: [
            { id: 'same', title: 'One', instruction: 'One.', needs: [] },
            { id: 'same', title: 'Two', instruction: 'Two.', needs: [] },
          ],
        }),
      ),
    /share the id/,
  );
});

test('every part inherits the whole task and its facts, not only its own instruction', () => {
  const one = plan();
  const prompt = partPrompt(one, one.parts[1]!, []);
  assert.match(prompt, /Compare three venues and book the best one\./);
  assert.match(prompt, /The owner is in Cairo\./);
  assert.match(prompt, /Budget is 2000 EGP\./);
  assert.match(prompt, /Look at the second venue\./);
  assert.doesNotMatch(prompt, /Look at the first venue\./);
});

test('a later part reads what the parts before it found, so it does not repeat their work', () => {
  const one = plan();
  const prompt = partPrompt(one, one.parts[1]!, [
    {
      id: 'one',
      title: 'First venue',
      agent: 'run-1',
      status: 'done',
      text: 'Venue one costs 900.',
      wallMs: 10,
    },
  ]);
  assert.match(prompt, /Venue one costs 900\./);
});

test('the merge agent reads every part in its own words, and which parts are missing', () => {
  const one = plan();
  const prompt = mergePrompt(one, [
    {
      id: 'one',
      title: 'First venue',
      agent: 'run-1',
      status: 'done',
      text: 'Venue one costs 900.',
      wallMs: 10,
    },
    {
      id: 'two',
      title: 'Second venue',
      agent: 'run-2',
      status: 'failed',
      text: '',
      reason: 'The site blocked the browser.',
      wallMs: 10,
    },
  ]);
  assert.match(prompt, /Venue one costs 900\./);
  assert.match(prompt, /two \(failed\)/);
  assert.match(prompt, /Say what is missing/);
  assert.doesNotMatch(prompt, /Every part finished/);
});

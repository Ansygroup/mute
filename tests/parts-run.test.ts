import assert from 'node:assert/strict';
import test from 'node:test';
import { runParts, type PartOutcome } from '../src/runtime/parts.ts';
import type { PartRecord, PartsPlan } from '../src/shared/parts-plan.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function plan(overrides: Partial<PartsPlan> = {}): PartsPlan {
  return {
    request: 'Compare three venues and book the best one.',
    facts: ['The owner is in Cairo.'],
    parts: [
      { id: 'one', title: 'First venue', instruction: 'Look at the first venue.', needs: [] },
      { id: 'two', title: 'Second venue', instruction: 'Look at the second venue.', needs: [] },
      { id: 'three', title: 'Third venue', instruction: 'Look at the third venue.', needs: [] },
    ],
    merge: { title: 'Merge', instruction: 'Pick one venue and say why.' },
    ...overrides,
  };
}

/** A part that takes `ms` and answers with its own id, the way a real agent answers. */
function answering(ms: number, outcome?: (part: string) => Partial<PartOutcome>) {
  const seen: Array<{ part: string; prompt: string; startedAt: number }> = [];
  const runPart = async (part: { id: string }, prompt: string): Promise<PartOutcome> => {
    seen.push({ part: part.id, prompt, startedAt: Date.now() });
    await sleep(ms);
    return {
      status: 'done',
      text: `${part.id} found something.`,
      agent: `agent-${part.id}`,
      ...outcome?.(part.id),
    };
  };
  return { runPart, seen };
}

test('three independent parts run at the same time, not one after another', async () => {
  const { runPart } = answering(80);
  const mergePrompts: string[] = [];
  const run = await runParts({
    plan: plan(),
    runPart,
    runMerge: async (prompt) => {
      mergePrompts.push(prompt);
      await sleep(20);
      return { status: 'done', text: 'Venue two wins.', agent: 'agent-merge' };
    },
  });
  assert.equal(run.parallel, 3, `the run had ${run.parallel} parts going at once, not 3`);
  // Three parts of 80 ms and a merge of 20 ms cost 260 ms one at a time; together they cost the
  // slowest part plus the merge. The bound is loose enough for a slow machine and far below serial.
  assert.ok(run.wallMs < 200, `the run took ${run.wallMs}ms, which is not three parts at once`);
  // Timers fire a millisecond or two early on a loaded machine, so the serial floor is 240 rather
  // than the exact 260: what this case proves is that the parts overlapped, not the timer's honesty.
  assert.ok(run.serialMs >= 240, `the serial cost was ${run.serialMs}ms`);
  assert.ok(run.serialMs - run.wallMs > 80, `saving was only ${run.serialMs - run.wallMs}ms`);
});

test('every part is given the whole task, and its own instruction', async () => {
  const { runPart, seen } = answering(1);
  await runParts({ plan: plan(), runPart, runMerge: async () => ({ status: 'done', text: 'ok' }) });
  assert.equal(seen.length, 3);
  for (const call of seen) {
    assert.match(call.prompt, /Compare three venues and book the best one\./);
    assert.match(call.prompt, /The owner is in Cairo\./);
  }
  assert.match(seen.find((call) => call.part === 'two')!.prompt, /Look at the second venue\./);
});

test('a part that fails does not stop the others, and the merge agent is told what is missing', async () => {
  const statuses: PartRecord[] = [];
  let mergePrompt = '';
  const run = await runParts({
    plan: plan(),
    runPart: async (part) => {
      if (part.id === 'two') throw new Error('The site blocked the browser.');
      return { status: 'done', text: `${part.id} found something.`, agent: `agent-${part.id}` };
    },
    runMerge: async (prompt) => {
      mergePrompt = prompt;
      return { status: 'done', text: 'Venue one wins; the second venue is unchecked.' };
    },
    onStatus: (record) => statuses.push(record),
  });
  assert.deepEqual(
    run.records.map((record) => [record.id, record.status]),
    [
      ['one', 'done'],
      ['two', 'failed'],
      ['three', 'done'],
    ],
  );
  assert.match(run.records[1]!.reason ?? '', /blocked the browser/);
  assert.match(mergePrompt, /two \(failed\)/);
  assert.match(mergePrompt, /The site blocked the browser\./);
  assert.equal(run.merged.text, 'Venue one wins; the second venue is unchecked.');
  // The screen is told about every change, so it can show who is running and who is done.
  assert.deepEqual([...new Set(statuses.map((record) => record.status))].sort(), [
    'done',
    'failed',
    'running',
  ]);
});

test('a part that stops short is recorded as needing the owner, not as a failure', async () => {
  const run = await runParts({
    plan: plan(),
    runPart: async (part) =>
      part.id === 'three'
        ? {
            status: 'needs-you',
            text: 'The third venue needs a sign-in.',
            reason: 'Sign-in required.',
          }
        : { status: 'done', text: `${part.id} found something.` },
    runMerge: async () => ({
      status: 'done',
      text: 'Two venues compared; the third needs a sign-in.',
    }),
  });
  assert.equal(run.records[2]!.status, 'needs-you');
  assert.match(run.records[2]!.text, /needs a sign-in/);
});

test('a part that needs another waits for it and reads its result', async () => {
  const order: string[] = [];
  const run = await runParts({
    plan: plan({
      parts: [
        { id: 'look', title: 'Look', instruction: 'Look around.', needs: [] },
        { id: 'book', title: 'Book', instruction: 'Book it.', needs: ['look'] },
      ],
    }),
    runPart: async (part, prompt) => {
      order.push(part.id);
      if (part.id === 'book') assert.match(prompt, /look found something\./);
      return { status: 'done', text: `${part.id} found something.` };
    },
    runMerge: async () => ({ status: 'done', text: 'Booked.' }),
  });
  assert.deepEqual(order, ['look', 'book']);
  assert.equal(run.parallel, 1, 'a plan with one ready part at a time ran more than one');
});

test('the merge agent runs once, after every part, and its answer is the one result', async () => {
  let merges = 0;
  const run = await runParts({
    plan: plan(),
    runPart: async (part) => {
      await sleep(5);
      return { status: 'done', text: `${part.id} found something.` };
    },
    runMerge: async (prompt) => {
      merges += 1;
      for (const id of ['one', 'two', 'three'])
        assert.match(prompt, new RegExp(`${id} found something`));
      return { status: 'done', text: 'One answer.' };
    },
  });
  assert.equal(merges, 1);
  assert.equal(run.merged.text, 'One answer.');
});

test('the run reports what coordinating the parts cost, apart from the parts themselves', async () => {
  const run = await runParts({
    plan: plan(),
    runPart: async () => {
      await sleep(40);
      return { status: 'done', text: 'found' };
    },
    runMerge: async () => {
      await sleep(30);
      return { status: 'done', text: 'merged' };
    },
  });
  // Beyond its slowest part, the run paid for the merge: that is the coordination cost.
  assert.ok(run.coordinationMs >= 25, `coordination cost was ${run.coordinationMs}ms`);
  assert.ok(run.coordinationMs < 120, `coordination cost ${run.coordinationMs}ms is not credible`);
  assert.equal(run.parallel, 3);
});

test('a stopped run stops instead of merging what it has', async () => {
  const controller = new AbortController();
  await assert.rejects(
    runParts({
      plan: plan(),
      runPart: async () => {
        controller.abort();
        return { status: 'done', text: 'found' };
      },
      runMerge: async () => ({ status: 'done', text: 'merged' }),
      signal: controller.signal,
    }),
    /stopped/,
  );
});

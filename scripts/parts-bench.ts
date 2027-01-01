/**
 * What splitting one task into parts is worth, measured on this machine.
 *
 * The parts are fake on purpose. A model call's latency is the provider's, and mixing it into this
 * number would hide the thing being measured: whether the work runs beside itself and what the
 * coordination costs. Each fake part sleeps for a fixed time and answers, the way a subagent does,
 * and both scenarios run the same parts with the same sleeps.
 *
 * Run: pnpm run measure:parts
 */
import { runParts } from '../src/runtime/parts.ts';
import { mergePrompt, partPrompt, planWaves, type PartsPlan } from '../src/shared/parts-plan.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What one part of the task takes, and what the merge over them takes. */
const work = { one: 1_200, two: 1_500, three: 900, merge: 700 };

const plan: PartsPlan = {
  request: 'Compare three venues and book the best one.',
  facts: ['The owner is in Cairo.', 'Budget is 2000 EGP.'],
  parts: [
    { id: 'one', title: 'First venue', instruction: 'Look at the first venue.', needs: [] },
    { id: 'two', title: 'Second venue', instruction: 'Look at the second venue.', needs: [] },
    { id: 'three', title: 'Third venue', instruction: 'Look at the third venue.', needs: [] },
  ],
  merge: { title: 'Merge', instruction: 'Pick one venue and say why.' },
};

const ms = (value: number) => `${Math.round(value)}ms`;

async function partWork(id: string, prompt: string) {
  await sleep(work[id as 'one' | 'two' | 'three']);
  return { status: 'done' as const, text: `${id} found something.`, agent: `agent-${id}` };
}

/** One agent doing every part in turn: what the same task costs without a split. */
async function serial() {
  const began = Date.now();
  const answered: string[] = [];
  for (const part of plan.parts) {
    const outcome = await partWork(part.id, partPrompt(plan, part, []));
    answered.push(outcome.text);
  }
  await sleep(work.merge);
  return { wallMs: Date.now() - began, parallel: 1, coordinationMs: 0, answered };
}

async function parallel() {
  const run = await runParts({
    plan,
    runPart: (part, prompt) => partWork(part.id, prompt),
    runMerge: async () => {
      await sleep(work.merge);
      return { status: 'done', text: 'Venue two wins.', agent: 'agent-merge' };
    },
  });
  return run;
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

const rounds = 3;
const serialRuns: Awaited<ReturnType<typeof serial>>[] = [];
const parallelRuns: Awaited<ReturnType<typeof parallel>>[] = [];
for (let round = 0; round < rounds; round++) {
  serialRuns.push(await serial());
  parallelRuns.push(await parallel());
}

const serialWalls = serialRuns.map((run) => run.wallMs);
const parallelWalls = parallelRuns.map((run) => run.wallMs);
const coordination = parallelRuns.map((run) => run.coordinationMs);
const agentsAtOnce = Math.max(...parallelRuns.map((run) => run.parallel));

const serialMedian = median(serialWalls);
const parallelMedian = median(parallelWalls);

console.log(`\nOne task, three independent parts and one merge (${rounds} rounds each)\n`);
console.log('scenario                        wall clock   agents at once   coordination');
console.log(
  `one after another (no split)    ${ms(serialMedian).padEnd(12)} ${String(1).padEnd(16)} ${ms(0)}`,
);
console.log(
  `parts at once, then one merge   ${ms(parallelMedian).padEnd(12)} ${String(agentsAtOnce).padEnd(16)} ${ms(median(coordination))}`,
);
console.log(`\nparts one at a time:  ${serialWalls.map(ms).join(', ')}`);
console.log(`parts at once:        ${parallelWalls.map(ms).join(', ')}`);
console.log(
  `faster by ${ms(serialMedian - parallelMedian)}, ${(serialMedian / parallelMedian).toFixed(2)}x`,
);
console.log(
  `waves: ${planWaves(plan)
    .map((wave) => wave.map((part) => part.id).join('+'))
    .join(' then ')}`,
);

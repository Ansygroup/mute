import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createSkillOutcomes } from '../src/server/skill-outcomes.ts';
import {
  formatSkillRun,
  recordSkillRun,
  skillRunTallies,
  type SkillRun,
} from '../src/server/skill-runs.ts';

function fixture() {
  skillRunTallies.clear();
  const runs: SkillRun[] = [];
  const recorded: Array<{ name: string; succeeded: boolean }> = [];
  let clock = 0;
  const outcomes = createSkillOutcomes(
    (name, succeeded) => {
      recorded.push({ name, succeeded });
    },
    (run) => {
      runs.push(run);
    },
    () => clock,
  );
  const advance = (ms: number) => {
    clock += ms;
  };
  return { outcomes, runs, recorded, advance };
}

test('a guide that is only loaded is not a run until the turn ends', () => {
  const { outcomes, runs, recorded } = fixture();
  outcomes.use('turn-1', 'travel', 'library');
  assert.deepEqual(runs, []);
  assert.deepEqual(recorded, []);
  outcomes.succeeded('turn-1');
  assert.equal(runs.length, 1);
  assert.equal(recorded.length, 1);
});

test('a finished turn writes one run per guide, timed from the load to the end of the turn', () => {
  const { outcomes, runs, advance } = fixture();
  outcomes.use('turn-1', 'travel', 'library');
  advance(1_200);
  outcomes.use('turn-1', 'my-own-route', 'learned');
  advance(300);
  outcomes.succeeded('turn-1');
  assert.deepEqual(
    runs.map(({ name, source, succeeded, durationMs }) => ({
      name,
      source,
      succeeded,
      durationMs,
    })),
    [
      { name: 'travel', source: 'library', succeeded: true, durationMs: 1_500 },
      { name: 'my-own-route', source: 'learned', succeeded: true, durationMs: 300 },
    ],
  );
});

test('a turn that failed on its own work writes a failed run for the guide it loaded', () => {
  const { outcomes, runs, recorded } = fixture();
  outcomes.use('turn-1', 'travel', 'library');
  outcomes.failed('turn-1', new Error('the site rejected the form'));
  assert.deepEqual(recorded, [{ name: 'travel', succeeded: false }]);
  assert.deepEqual(
    runs.map(({ name, succeeded }) => ({ name, succeeded })),
    [{ name: 'travel', succeeded: false }],
  );
});

test('a failure of the model service says nothing about the guide, so it is not a run', () => {
  const { outcomes, runs, recorded } = fixture();
  outcomes.use('turn-1', 'travel', 'library');
  outcomes.failed('turn-1', new Error('the owner stopped the turn'), true);
  assert.deepEqual(runs, []);
  assert.deepEqual(recorded, []);
});

test('loading the same guide twice in one turn is one run, timed from the first load', () => {
  const { outcomes, runs, advance } = fixture();
  outcomes.use('turn-1', 'travel', 'library');
  advance(400);
  outcomes.use('turn-1', 'travel', 'library');
  advance(100);
  outcomes.succeeded('turn-1');
  assert.deepEqual(
    runs.map(({ name, durationMs }) => ({ name, durationMs })),
    [{ name: 'travel', durationMs: 500 }],
  );
});

test('a turn that loaded nothing writes nothing', () => {
  const { outcomes, runs } = fixture();
  outcomes.succeeded('turn-1');
  outcomes.failed('turn-2', new Error('no work'));
  assert.deepEqual(runs, []);
});

test('a run line names the guide, where it came from, how it ended and how long it took', () => {
  const run: SkillRun = {
    name: 'travel',
    source: 'library',
    succeeded: true,
    durationMs: 1_500.4,
  };
  assert.equal(formatSkillRun(run), '[skill] travel source=library ok=1 ms=1500');
});

test('the tally adds up per guide and keeps a library guide apart from a learned one', () => {
  const lines: string[] = [];
  const log = (line: string) => {
    lines.push(line);
  };
  skillRunTallies.clear();
  recordSkillRun({ name: 'travel', source: 'library', succeeded: true, durationMs: 100 }, log);
  recordSkillRun({ name: 'travel', source: 'library', succeeded: false, durationMs: 50 }, log);
  recordSkillRun({ name: 'travel', source: 'learned', succeeded: true, durationMs: 25 }, log);
  assert.deepEqual(skillRunTallies.get('library:travel'), {
    runs: 2,
    succeeded: 1,
    failed: 1,
    totalMs: 150,
  });
  assert.deepEqual(skillRunTallies.get('learned:travel'), {
    runs: 1,
    succeeded: 1,
    failed: 0,
    totalMs: 25,
  });
  assert.deepEqual(lines, [
    '[skill] travel source=library ok=1 ms=100',
    '[skill] travel source=library ok=0 ms=50',
    '[skill] travel source=learned ok=1 ms=25',
  ]);
});

test('the library read reports the load and the server counts it, so the counter cannot go silent', async () => {
  const runtime = await readFile(new URL('../src/runtime/tools.ts', import.meta.url), 'utf8');
  const server = await readFile(new URL('../src/server/composition.ts', import.meta.url), 'utf8');
  assert.match(runtime, /context\.manage\('skill_used'/);
  assert.match(server, /if \(action === 'skill_used'\)/);
  assert.match(server, /skillOutcomes\.use\(turn\.turnId, String\(args\.name\), 'library'\)/);
});

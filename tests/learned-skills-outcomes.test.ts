import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type pg from 'pg';
import type { MemoryCurator } from '../src/ports/memory-curator.ts';
import { ContextLimitError, ModelRequestError, OutputLimitError } from '../src/ports/agent.ts';
import { createLearnedSkills } from '../src/server/learned-skills.ts';
import { createMemoryService } from '../src/server/memory.ts';
import { spendingLimitReached } from '../src/server/ledger.ts';
import { createSkillOutcomes, transientFailure } from '../src/server/skill-outcomes.ts';
import { memoryObjectStore } from './fixtures/object-store.ts';

function fixture() {
  const memory = createMemoryService({
    pool: {
      query: async () => ({ rows: [{ now: new Date().toISOString() }] }),
    } as unknown as pg.Pool,
    ownerId: 'outcome-owner',
    store: memoryObjectStore(),
  });
  const curator: MemoryCurator = {
    id: 'fixture',
    configured: true,
    curate: async (request) => {
      const draft = (request.input as { draft: { description: string; body: string } }).draft;
      return { skill: { description: draft.description, body: draft.body } };
    },
  };
  const skills = createLearnedSkills({
    memory,
    curator,
    builtIn: ['travel'],
    redact: (text) => text,
  });
  // The recorder is async in production, so wait for every pending write before reading.
  const pending: Promise<unknown>[] = [];
  const outcomes = createSkillOutcomes((name, ok) => {
    const write = skills.recordOutcome(name, ok);
    pending.push(write);
    return write;
  });
  const settle = () => Promise.all(pending.splice(0));
  return { skills, outcomes, settle };
}

const save = (skills: ReturnType<typeof fixture>['skills'], name: string, overlayFor?: string) =>
  skills.learn(
    {
      action: 'save',
      name,
      description: 'Use when testing synthetic flows.',
      body: 'Open the fixture page.',
      ...(overlayFor ? { overlayFor } : {}),
    },
    randomUUID(),
  );

test('only failures that point at the skill count against it', () => {
  assert.equal(transientFailure(new Error('The page changed')), false);
  assert.equal(transientFailure(new ModelRequestError('down')), true);
  assert.equal(transientFailure(new ContextLimitError('too long')), true);
  assert.equal(transientFailure(new OutputLimitError('too long')), true);
  assert.equal(transientFailure(new Error(spendingLimitReached)), true);
  assert.equal(transientFailure(Object.assign(new Error('x'), { name: 'AbortError' })), true);
  assert.equal(transientFailure(new Error('x'), true), true);
});

test('a skill a turn read goes stale after two failed turns and leaves the prompt index', async () => {
  const { skills, outcomes, settle } = fixture();
  await save(skills, 'synthetic-portal-export');
  assert.deepEqual(
    (await skills.index()).map((item) => item.name),
    ['synthetic-portal-export'],
  );
  for (let round = 0; round < 2; round++) {
    const turn = randomUUID();
    await skills.read('synthetic-portal-export');
    outcomes.use(turn, 'synthetic-portal-export');
    outcomes.failed(turn, new Error('The export button was missing'));
    await settle();
    assert.equal((await skills.index()).length, round === 0 ? 1 : 0, `after failure ${round + 1}`);
  }
  const turn = randomUUID();
  outcomes.use(turn, 'synthetic-portal-export');
  outcomes.succeeded(turn);
  await settle();
  assert.deepEqual(
    (await skills.index()).map((item) => item.name),
    ['synthetic-portal-export'],
  );
});

test('transient failures, unused skills and settled turns record nothing', async () => {
  const { skills, outcomes, settle } = fixture();
  await save(skills, 'synthetic-portal-export');
  for (const error of [
    new ModelRequestError('down'),
    new ContextLimitError('too long'),
    new Error(spendingLimitReached),
  ]) {
    const turn = randomUUID();
    outcomes.use(turn, 'synthetic-portal-export');
    outcomes.failed(turn, error);
  }
  const stopped = randomUUID();
  outcomes.use(stopped, 'synthetic-portal-export');
  outcomes.failed(stopped, new Error('stopped'), true);
  outcomes.failed(randomUUID(), new Error('A turn that read no skill'));
  const twice = randomUUID();
  outcomes.use(twice, 'synthetic-portal-export');
  outcomes.failed(twice, new Error('first'));
  outcomes.failed(twice, new Error('second, the turn was already settled'));
  await settle();
  assert.equal((await skills.index()).length, 1);
});

test('an overlay a turn used is scored with the turn, and a stale overlay stops applying', async () => {
  const { skills, outcomes, settle } = fixture();
  await save(skills, 'my-travel-prefs', 'travel');
  assert.equal((await skills.overlayFor('travel'))?.length, 1);
  for (let round = 0; round < 2; round++) {
    const turn = randomUUID();
    for (const overlay of (await skills.overlayFor('travel')) ?? [])
      outcomes.use(turn, overlay.name);
    outcomes.failed(turn, new Error('The booking flow failed'));
    await settle();
  }
  assert.equal(await skills.overlayFor('travel'), undefined);
});

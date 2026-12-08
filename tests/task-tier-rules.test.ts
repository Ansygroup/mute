import assert from 'node:assert/strict';
import test from 'node:test';
import { tierFor } from '../src/shared/task-tier.ts';
import {
  classifyTurn,
  defaultTierRules,
  parseTierRules,
  type TierRules,
  type TurnFacts,
} from '../src/shared/task-tier-rules.ts';

const facts: TurnFacts = {
  source: 'user',
  channel: 'web',
  prompt: 'What is the status of the build?',
  background: false,
  proactive: false,
  media: false,
};

function rules(value: unknown) {
  return parseTierRules(value, 'task-tiers.json');
}

const scheduled: TierRules = rules({
  version: 1,
  default: { kind: 'ordinary', sensitivity: 'internal' },
  rules: [{ name: 'scheduled-work', when: { source: ['schedule'] }, kind: 'building' }],
});

test('a turn no rule matches takes the document default', () => {
  assert.deepEqual(classifyTurn(facts, defaultTierRules), {
    kind: 'ordinary',
    sensitivity: 'internal',
    rule: 'default',
  });
});

test('a rule decides from the facts the turn carries, and the result names it', () => {
  const shape = classifyTurn({ ...facts, source: 'schedule' }, scheduled);
  assert.deepEqual(shape, { kind: 'building', sensitivity: 'internal', rule: 'scheduled-work' });
  assert.equal(tierFor(shape), 'T1');
});

test('the first matching rule wins, so the file order is the precedence', () => {
  const ordered = rules({
    version: 1,
    default: { kind: 'ordinary', sensitivity: 'internal' },
    rules: [
      { name: 'with-media', when: { media: true }, kind: 'extraction', sensitivity: 'private' },
      { name: 'any-user', when: { source: ['user'] }, kind: 'reminder', sensitivity: 'public' },
    ],
  });
  assert.equal(classifyTurn({ ...facts, media: true }, ordered).rule, 'with-media');
  assert.equal(classifyTurn(facts, ordered).rule, 'any-user');
});

test('a rule that sets only the sensitivity keeps the default kind', () => {
  const only = rules({
    version: 1,
    default: { kind: 'ordinary', sensitivity: 'internal' },
    rules: [{ name: 'private-data', when: { source: ['task'] }, sensitivity: 'private' }],
  });
  assert.deepEqual(classifyTurn({ ...facts, source: 'task' }, only), {
    kind: 'ordinary',
    sensitivity: 'private',
    rule: 'private-data',
  });
});

test('a prompt length rule reads the prompt the turn carries', () => {
  const short = rules({
    version: 1,
    default: { kind: 'ordinary', sensitivity: 'internal' },
    rules: [{ name: 'short', when: { maxPromptChars: 10 }, kind: 'reminder' }],
  });
  assert.equal(classifyTurn({ ...facts, prompt: 'hi' }, short).rule, 'short');
  assert.equal(classifyTurn(facts, short).rule, 'default');
});

test('a rules file the code cannot read is refused with the reason and the place', () => {
  assert.throws(
    () =>
      rules({
        version: 1,
        default: { kind: 'ordinary', sensitivity: 'internal' },
        rules: [
          { name: 'a', when: { source: ['user'] } },
          { name: 'a', when: { media: true } },
        ],
      }),
    /use the name "a" twice/,
  );
  assert.throws(
    () =>
      rules({
        version: 1,
        default: { kind: 'ordinary', sensitivity: 'internal' },
        rules: [{ name: 'empty', when: {} }],
      }),
    /has no condition/,
  );
  assert.throws(
    () =>
      rules({
        version: 1,
        default: { kind: 'ordinary', sensitivity: 'internal' },
        rules: [{ name: 'backwards', when: { minPromptChars: 50, maxPromptChars: 10 } }],
      }),
    /minimum length above its maximum/,
  );
  assert.throws(
    () =>
      rules({
        version: 1,
        default: { kind: 'ordinary', sensitivity: 'internal' },
        rules: [{ name: 'typo', when: { medai: true } }],
      }),
    /not valid/,
  );
  assert.throws(
    () =>
      rules({
        version: 1,
        default: { kind: 'ordinary', sensitivity: 'internal' },
        rules: [{ name: 'unknown-kind', when: { source: ['user'] }, kind: 'shopping' }],
      }),
    /not valid/,
  );
});

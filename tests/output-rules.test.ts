import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completionProblem,
  defaultOutput,
  layoutShape,
  messageBody,
  messageProblem,
  outputProblems,
  repeatsShape,
  sourceConditionProblem,
} from '../src/shared/output-rules.ts';

/*
 * Four rules, each measured against the habit it exists to stop. Every test has
 * the bad case that must be refused and the good case that must pass, so a rule
 * that stops working fails here rather than in a customer's answer.
 */

const bulleted = '- merged #242\n- merged #243\n- merged #244';
const prose =
  'The release is out. All three pull requests landed, and the last check on main is running now, so the next thing you hear is either a green line or the one test that broke.';

test('rule 1: two outputs in a row do not share a shape', () => {
  assert.equal(repeatsShape(bulleted, '- one\n- two\n- three'), true);
  assert.equal(repeatsShape(bulleted, prose), false);
  assert.equal(repeatsShape(undefined, bulleted), false, 'the first output has nothing to repeat');
  // Two short lines are a conversation, not a template.
  assert.equal(repeatsShape('one line here', 'another single line'), false);
  // A long answer that repeats its structure is the template this rule is for.
  const long = (n: number) =>
    Array.from({ length: 14 }, (_, i) => `Line ${i + 1} of the report at ${n}.`).join('\n');
  assert.equal(repeatsShape(long(1), long(2)), true);
});

test('rule 1: the shape reads the form, not the words', () => {
  assert.equal(layoutShape(bulleted).form, 'bullets');
  assert.equal(layoutShape('1. first\n2. second').form, 'numbered');
  assert.equal(layoutShape('# Title\n\nbody text').form, 'mixed');
  assert.equal(layoutShape('short').length, 'short');
});

test('rule 2: a finished claim without evidence is refused', () => {
  const refused = completionProblem({ claim: 'Merged all three.', evidence: [] });
  assert.match(refused ?? '', /evidence/);
  const accepted = completionProblem({
    claim: 'Merged all three.',
    evidence: [
      { source: 'github', id: 'Ansygroup/mute#242', version: '3ffdbfd9' },
      { source: 'github', id: 'Ansygroup/mute#243', version: '7de3d12c' },
    ],
  });
  assert.equal(accepted, undefined);
});

test('rule 2: evidence with a blank field is not evidence', () => {
  assert.match(
    completionProblem({
      claim: 'Merged it.',
      evidence: [{ source: 'github', id: '', version: 'abc123' }],
    }) ?? '',
    /source, an id and a version/,
  );
});

test('rule 2: a sentence that claims nothing is not held to evidence', () => {
  assert.equal(
    completionProblem({ claim: 'The check is still running.', evidence: [] }),
    undefined,
  );
});

test('rule 3: a condition has to be read from its own source', () => {
  assert.match(sourceConditionProblem(undefined) ?? '', /read from that source/);
  assert.match(
    sourceConditionProblem({ url: 'piper', condition: 'MIT', readAt: '2026-12-06T00:00:00Z' }) ??
      '',
    /https address/,
  );
  assert.match(
    sourceConditionProblem({
      url: 'https://example.test/x',
      condition: '',
      readAt: '2026-12-06T00:00:00Z',
    }) ?? '',
    /empty/,
  );
  assert.match(
    sourceConditionProblem({
      url: 'https://example.test/x',
      condition: 'MIT',
      readAt: 'yesterday',
    }) ?? '',
    /time it was read/,
  );
  assert.equal(
    sourceConditionProblem({
      url: 'https://github.com/rhasspy/piper',
      condition: 'MIT, read from the LICENSE file at the repository root',
      readAt: '2026-12-06T00:00:00Z',
    }),
    undefined,
  );
});

test('rule 4: the default answer is the one result, details only on request', () => {
  const output = { result: 'All three merged.', details: ['#242 3ffdbfd9', '#243 7de3d12c'] };
  assert.equal(defaultOutput(output, false), 'All three merged.');
  assert.equal(defaultOutput(output, true), 'All three merged.\n\n#242 3ffdbfd9\n\n#243 7de3d12c');
});

test('every rule reports together, so one answer can be held to all four', () => {
  const problems = outputProblems({
    previous: bulleted,
    next: '- one\n- two\n- three',
    completion: { claim: 'Merged all three.', evidence: [] },
    sourceConditions: [undefined],
  });
  assert.equal(problems.length, 3);
  assert.equal(outputProblems({ next: prose }).length, 0);
});

test('rule 4: details without a request are refused, and go through when asked for', () => {
  assert.match(
    messageProblem({ text: 'All three merged.', details: ['#242 3ffdbfd9'] }) ?? '',
    /details only when they were asked for/,
  );
  assert.equal(
    messageProblem({ text: 'All three merged.', details: ['#242 3ffdbfd9'], detailsAsked: true }),
    undefined,
  );
  assert.equal(messageBody('All three merged.', ['#242 3ffdbfd9'], false), 'All three merged.');
  assert.equal(
    messageBody('All three merged.', ['#242 3ffdbfd9'], true),
    'All three merged.\n\n#242 3ffdbfd9',
  );
});

test('rule 3: a stated condition with no source read behind it is refused', () => {
  assert.match(
    messageProblem({ text: "Piper's licence is MIT, so we can ship it." }) ?? '',
    /read from that source/,
  );
  assert.equal(
    messageProblem({
      text: "Piper's licence is MIT, so we can ship it.",
      conditions: [
        {
          url: 'https://github.com/rhasspy/piper',
          condition: 'MIT, from the LICENSE file at the repository root',
          readAt: '2026-12-06T00:00:00Z',
        },
      ],
    }),
    undefined,
  );
  assert.match(
    messageProblem({
      text: 'The plan costs what the page says.',
      conditions: [{ url: 'https://example.test', condition: '', readAt: '2026-12-06T00:00:00Z' }],
    }) ?? '',
    /empty/,
  );
});

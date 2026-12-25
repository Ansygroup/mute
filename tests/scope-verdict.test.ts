// A docs-only change could not merge.
//
// #1368 is one line in AGENTS.md. Its scope job succeeded, every heavy job skipped, and the rollup
// failed with "the scope job gave no verdict (''), so nothing is sanctioned". The rollup was right:
// a skip nobody sanctioned is not a pass.
//
// The cause was in this file. The scope job declared its verdicts on one step, and the step that
// speaks for a change that is not code wrote them on another, so a docs-only change published an
// empty verdict for all four. #1356, an older docs pull request, fails the same way, and the two
// steps were introduced in the same commit (d798feb5, 2026-12-24T17:26Z), so this path never worked.
//
// These tests read the workflow rather than describe it: the verdicts a docs-only change emits are
// taken from the step's own shell, and the job outputs are evaluated against them the way the runner
// would.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';

interface Step {
  id?: string;
  run?: string;
}
interface Workflow {
  jobs: {
    scope: { outputs: Record<string, string>; steps: Step[] };
  };
}

const workflow = parse(
  await readFile(new URL('../.github/workflows/check.yml', import.meta.url), 'utf8'),
) as Workflow;
const scope = workflow.jobs.scope;
const VERDICTS = ['shard', 'live', 'voice', 'extras'] as const;

/** Evaluate one `${{ ... }}` expression the way the runner would, against a steps context. */
function evaluate(
  value: string,
  steps: Record<string, { outputs: Record<string, string> }>,
): string {
  const expression = /\$\{\{\s*(.+?)\s*\}\}/.exec(value)?.[1];
  if (!expression) return value;
  return new Function('steps', `return (${expression});`)(steps) as string;
}

/** What the step with this id writes to $GITHUB_OUTPUT, read out of its own script. */
function emitted(id: string): Record<string, string> {
  const step = scope.steps.find((candidate) => candidate.id === id);
  assert.ok(step?.run, `the scope job has no step with id ${id}`);
  const written = [...step.run.matchAll(/echo "([A-Za-z_]+)=(.*)" >> "\$GITHUB_OUTPUT"/g)];
  return Object.fromEntries(written.map((match) => [match[1], match[2]]));
}

test('a docs-only change publishes a verdict instead of an empty string', () => {
  // The shape of #1368: the classifier said not code, so the selector never ran and this step did.
  const steps = {
    changed: { outputs: { code: 'false' } },
    suite: { outputs: {} },
    none: { outputs: emitted('none') },
  };
  for (const key of VERDICTS)
    assert.equal(
      evaluate(scope.outputs[key], steps),
      'skip',
      `${key} came back empty for a docs change`,
    );
});

test('a docs-only verdict says which jobs still have something to check', () => {
  const reason = emitted('none').reason;
  for (const job of ['docs', 'format', 'gates']) assert.match(reason, new RegExp(job));
  assert.match(reason, /not code/);
});

test('a change that is code still takes the verdict from the selector', () => {
  const steps = {
    changed: { outputs: { code: 'true' } },
    suite: {
      outputs: {
        shard: 'files',
        live: 'skip',
        voice: 'skip',
        extras: 'skip',
        selected: 'tests/browser.test.ts',
        reason:
          'src/web/pages/chat.tsx (the surfaces the browser drives); tests/browser.test.ts imports this change',
      },
    },
    none: { outputs: {} },
  };
  assert.equal(evaluate(scope.outputs.shard, steps), 'files');
  assert.equal(evaluate(scope.outputs.selected, steps), 'tests/browser.test.ts');
  assert.match(evaluate(scope.outputs.reason, steps), /browser\.test\.ts/);
});

test('a step that produced nothing does not hide behind the other one', () => {
  // Neither step answering is still no verdict: the fallback must not invent one.
  const steps = {
    changed: { outputs: { code: '' } },
    suite: { outputs: {} },
    none: { outputs: {} },
  };
  for (const key of VERDICTS) assert.equal(evaluate(scope.outputs[key], steps) ?? '', '');
});

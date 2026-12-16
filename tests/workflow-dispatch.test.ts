// A commit already on main could not be checked again.
// The workflow ran on a push to main and on a pull request, and nothing else.
// A manual run is the only way to ask whether a given commit passes on today's runner.
// It changes no code to ask.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';

const workflow = parse(
  await readFile(new URL('../.github/workflows/check.yml', import.meta.url), 'utf8'),
) as { on: Record<string, unknown> };

test('the check workflow can be started by hand', () => {
  assert.ok(
    Object.hasOwn(workflow.on, 'workflow_dispatch'),
    'check.yml has no workflow_dispatch trigger, so no commit can be checked on demand',
  );
});

test('a manual run still needs the same workflow, so it checks the same things', () => {
  assert.ok(Object.hasOwn(workflow.on, 'push'));
  assert.ok(Object.hasOwn(workflow.on, 'pull_request'));
});

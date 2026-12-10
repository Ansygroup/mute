// Every commit that reaches main must get its own full check run.
// Keying the group on the ref cancelled the previous commit's run instead.
// Two merges landed seconds apart and left a commit with nothing checking it.
// A pull request is different.
// A newer push makes the older run pointless.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'yaml';

const workflow = parse(
  await readFile(new URL('../.github/workflows/check.yml', import.meta.url), 'utf8'),
) as { concurrency: { group: string; 'cancel-in-progress': unknown } };

type Github = { event_name: string; ref: string; sha: string };

/** Evaluate one `${{ ... }}` expression the way the runner would, against a context. */
function evaluate(value: string, github: Github): unknown {
  const expression = /\$\{\{\s*(.+?)\s*\}\}/.exec(value)?.[1];
  if (!expression) return value;
  return new Function('github', `return (${expression});`)(github);
}

const group = (github: Github) => evaluate(workflow.concurrency.group, github) as string;
const cancels = (github: Github) =>
  evaluate(workflow.concurrency['cancel-in-progress'] as string, github);

const mainPush = (sha: string): Github => ({ event_name: 'push', ref: 'refs/heads/main', sha });
const pullRequest = (number: number, sha: string): Github => ({
  event_name: 'pull_request',
  ref: `refs/pull/${number}/merge`,
  sha,
});

test('two commits on main never share a group, so neither run cancels the other', () => {
  assert.notEqual(group(mainPush('a'.repeat(40))), group(mainPush('b'.repeat(40))));
  assert.equal(cancels(mainPush('a'.repeat(40))), false);
});

test('a pull request keeps one group per branch and cancels the older run', () => {
  assert.equal(group(pullRequest(544, 'a'.repeat(40))), group(pullRequest(544, 'b'.repeat(40))));
  assert.notEqual(group(pullRequest(544, 'a'.repeat(40))), group(pullRequest(545, 'a'.repeat(40))));
  assert.equal(cancels(pullRequest(544, 'a'.repeat(40))), true);
});

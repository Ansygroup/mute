import assert from 'node:assert/strict';
import test from 'node:test';

// @ts-expect-error the classifier is plain .mjs with no declarations; the tests below pin its shape.
import { isCode } from '../scripts/ci-code-scope.mjs';

// The classifier is the only thing between a misclassified change and main: when it says a change
// is not code, every heavy job skips and the `check` rollup reports success with nothing run. Each
// arm below is one of the ways that could go wrong.

test('a change to the product is code', () => {
  assert.equal(isCode(['src/server/thread.ts']), true);
  assert.equal(isCode(['desktop/main/main.mjs']), true);
  assert.equal(isCode(['package.json']), true);
  assert.equal(isCode(['tests/thread.test.ts']), true);
});

test('a change confined to the docs is not code', () => {
  assert.equal(isCode(['docs/measure.md']), false);
  assert.equal(isCode(['docs/src/content/docs/contribute/pull-requests.mdx']), false);
  assert.equal(isCode(['README.md']), false);
  assert.equal(isCode(['docs/measure.md', 'README.md', 'AGENTS.md']), false);
});

test('the product Markdown the runtime loads is code, and the agent-facing skills are not', () => {
  assert.equal(isCode(['src/runtime/skills/ast-grep/SKILL.md']), true);
  assert.equal(isCode(['src/frame/README.md']), true);
  assert.equal(isCode(['skills/explainer-video/SKILL.md']), true);
  assert.equal(isCode(['.agents/skills/changing-mute/SKILL.md']), false);
});

test('one file outside the docs makes the whole change code', () => {
  assert.equal(isCode(['docs/measure.md', 'scripts/batch2-through-mute.mjs']), true);
  assert.equal(isCode(['README.md', 'src/web/app.tsx']), true);
});

test('an empty change is not code, and no files at all is not code', () => {
  assert.equal(isCode([]), false);
});

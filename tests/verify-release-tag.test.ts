// Which workflows a tag push starts, before the tag is pushed.
//
// The release check is started by a tag push, because a dispatch needs the Actions permission the
// Repository token does not carry. The cost is that the tag name is the trigger: `mute-v*` starts
// The release build and `verify/mute-v*` starts the check, and one wrong name published a stray
// Build. These cases pin the patterns to the workflows that really exist.

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  matchesTagPattern,
  planTagPush,
  pushTriggerOf,
  readWorkflowTriggers,
  releaseTagFor,
  verifyTagFor,
  workflowsStartedByTag,
} from '../scripts/verify-release-tag.ts';

const directory = fileURLToPath(new URL('../.github/workflows', import.meta.url));
const workflows = await readWorkflowTriggers(directory);

// A published tag answers two questions about the artifact a person downloads: that it installs and
// Answers a message once a key is given (release-verify), and that it opens chat with no key at all
// (windows-no-key-open). The second one is on the tag rather than on a dispatch because a verdict
// That depends on someone remembering to dispatch it is a verdict that gets skipped on the release
// Where it matters.
test('the verify tag starts the release check and the no-key check, and nothing else', () => {
  assert.deepEqual(workflowsStartedByTag(workflows, verifyTagFor('0.10.10')), [
    'release-verify.yml',
    'windows-no-key-open.yml',
  ]);
});

test('the release tag starts the release builds and nothing else', () => {
  assert.deepEqual(workflowsStartedByTag(workflows, releaseTagFor('0.10.10')), [
    'linux-build.yml',
    'windows-build.yml',
  ]);
});

test('a push filtered by branches never runs for a tag', () => {
  const started = workflowsStartedByTag(workflows, 'mute-v0.10.10');
  assert.ok(!started.includes('check.yml'));
  assert.ok(!started.includes('soak.yml'));
});

test('a star stops at a slash and a double star crosses one', () => {
  assert.equal(matchesTagPattern('mute-v*', 'mute-v0.10.10'), true);
  assert.equal(matchesTagPattern('mute-v*', 'verify/mute-v0.10.10'), false);
  assert.equal(matchesTagPattern('verify/mute-v*', 'verify/mute-v0.10.10'), true);
  assert.equal(matchesTagPattern('**/mute-v*', 'verify/mute-v0.10.10'), true);
  assert.equal(matchesTagPattern('verify/?ute-v*', 'verify/mute-v0.10.10'), true);
  assert.equal(matchesTagPattern('verify/mute-v0.10.1', 'verify/mute-v0.10.10'), false);
});

test('a negated pattern keeps a workflow out of the tag it names', () => {
  const trigger = pushTriggerOf('example.yml', {
    on: { push: { tags: ['verify/**', '!verify/old-*'] } },
  });
  assert.ok(trigger);
  assert.deepEqual(workflowsStartedByTag([trigger], 'verify/mute-v0.10.10'), ['example.yml']);
  assert.deepEqual(workflowsStartedByTag([trigger], 'verify/old-v0.9.0'), []);
});

test('a bare push runs for a tag, and a branch-filtered push does not', () => {
  const bare = pushTriggerOf('bare.yml', { on: ['push'] });
  const branches = pushTriggerOf('branches.yml', { on: { push: { branches: ['main'] } } });
  assert.ok(bare && branches);
  assert.deepEqual(workflowsStartedByTag([bare, branches], 'mute-v0.10.10'), ['bare.yml']);
});

test('a tag that would start the release build is refused before anything is pushed', () => {
  assert.throws(
    () =>
      planTagPush({
        tag: releaseTagFor('0.10.10'),
        sha: 'a'.repeat(40),
        workflows,
        releaseBuild: 'windows-build.yml',
      }),
    /starts windows-build\.yml, which publishes a release/,
  );
});

test('a tag that starts no workflow is refused, because it proves nothing', () => {
  assert.throws(
    () =>
      planTagPush({
        tag: 'verify/mute-v0.10.10',
        sha: 'a'.repeat(40),
        workflows: [],
        releaseBuild: 'windows-build.yml',
      }),
    /starts no workflow/,
  );
});

test('the plan moves the tag onto the commit it was given', () => {
  const plan = planTagPush({
    tag: verifyTagFor('0.10.10'),
    sha: 'b'.repeat(40),
    workflows,
    releaseBuild: 'windows-build.yml',
  });
  assert.deepEqual(plan.started, ['release-verify.yml', 'windows-no-key-open.yml']);
  assert.deepEqual(plan.command, ['git', 'tag', '-f', 'verify/mute-v0.10.10', 'b'.repeat(40)]);
});

test('a version that is not three numbers cannot become a tag', () => {
  assert.throws(() => verifyTagFor('v0.10.10'), /is not a release version/);
  assert.throws(() => verifyTagFor('0.10'), /is not a release version/);
  assert.equal(verifyTagFor('0.10.10'), 'verify/mute-v0.10.10');
});

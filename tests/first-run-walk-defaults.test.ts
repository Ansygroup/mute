import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { replyVerdict, walkRoads } from '../scripts/lib/first-run-roads.mjs';

/*
 * The release gate could skip the key screens and then pass on an empty reply.
 *
 * The walk walked the key screens only when `FIRST_RUN_REQUIRE_PROVIDER` was set, and failed an
 * empty reply only when `FIRST_RUN_REQUIRE_ANSWER` was set. The two workflows that decide whether a
 * release is good, `release-verify` and `windows-drive-turn`, set neither - so the app's own
 * `llmReady` decided the road, and that field answers yes for a local road that has not given up
 * (`src/shared/contracts.ts:288`). Run 53087433713 is the recorded instance: a real key, every key
 * screen skipped, a turn that streamed reasoning and no content.
 *
 * These drive the decisions themselves rather than the script's source text, because a test that
 * reads source text can only say the words are there.
 */
test('nothing set means the key road, and the local road is asked for by name', () => {
  const byDefault = walkRoads({ configured: true, allowLocalRoad: false });
  assert.equal(byDefault.skip, false, 'a run that asked for nothing skipped the key screens');
  assert.match(byDefault.line ?? '', /did not ask for the local road/);

  const asked = walkRoads({ configured: true, allowLocalRoad: true });
  assert.equal(asked.skip, true);
  assert.match(asked.line ?? '', /FIRST_RUN_ALLOW_LOCAL_ROAD=1 was asked for/);

  // Nothing is configured: the walk takes the key road because there is nothing else to take.
  const unconfigured = walkRoads({ configured: false, allowLocalRoad: false });
  assert.equal(unconfigured.skip, false);
  assert.equal(unconfigured.line, null);
});

test('a missing reply fails the walk, and a saturated provider does not', () => {
  assert.equal(replyVerdict({ outcome: 'answered' }), 'pass');
  assert.equal(replyVerdict({ outcome: 'no reply' }), 'fail');
  assert.equal(replyVerdict({ outcome: 'could not answer' }), 'fail');
  // A saturated provider is a statement about someone else's service, not about the build.
  assert.equal(replyVerdict({ outcome: 'provider busy' }), 'neutral');
  // A job whose own question needs a model to have run asks for the stricter reading.
  assert.equal(replyVerdict({ outcome: 'provider busy', failOnBusyProvider: true }), 'fail');
  // And a job that means to run without an answer at all can say so.
  assert.equal(replyVerdict({ outcome: 'no reply', allowNoAnswer: true }), 'neutral');
});

test('the walk uses those decisions rather than deciding inline', () => {
  const script = readFileSync(
    new URL('../scripts/first-run-chat-windows.mjs', import.meta.url),
    'utf8',
  );
  assert.match(script, /walkRoads\(/, 'the road is decided inline again');
  assert.match(script, /replyVerdict\(/, 'the reply verdict is decided inline again');
  assert.doesNotMatch(script, /process\.env\.FIRST_RUN_REQUIRE_PROVIDER/);
  assert.doesNotMatch(script, /process\.env\.FIRST_RUN_REQUIRE_ANSWER/);
});

test('the workflows that gate a release take the key road and the default verdict', () => {
  for (const name of ['release-verify.yml', 'windows-drive-turn.yml']) {
    const workflow = readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(
      workflow,
      /^\s*FIRST_RUN_ALLOW_LOCAL_ROAD:/m,
      `${name} tests the local road`,
    );
    assert.doesNotMatch(workflow, /^\s*FIRST_RUN_FAIL_ON_BUSY:/m, `${name} fails on saturation`);
    assert.doesNotMatch(
      workflow,
      /^\s*FIRST_RUN_ALLOW_NO_ANSWER:/m,
      `${name} opts out of an answer`,
    );
  }
  // The job whose question needs a model to have run asks for the stricter reading, by name.
  const parts = readFileSync(
    new URL('../.github/workflows/parts-board.yml', import.meta.url),
    'utf8',
  );
  assert.match(parts, /^\s*FIRST_RUN_FAIL_ON_BUSY: '1'$/m);
});

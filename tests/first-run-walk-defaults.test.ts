import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/*
 * The release gate could skip the key screens and still pass.
 *
 * `scripts/first-run-chat-windows.mjs` walked the key screens only when `FIRST_RUN_REQUIRE_PROVIDER`
 * was set, and the two workflows that decide whether a release is good - `release-verify` and
 * `windows-drive-turn` - never set it. So on those walks the app's own `llmReady` decided, and that
 * field answers yes for a local road that has not given up (`src/shared/contracts.ts:288`), which on
 * a packaged install is the state it is in before anything else. Run 53087433713 is the recorded
 * instance: a real key, every key screen skipped, a turn that streamed reasoning and no content.
 *
 * These hold the direction of the default, because a default is what nobody reads.
 */
const script = readFileSync(
  new URL('../scripts/first-run-chat-windows.mjs', import.meta.url),
  'utf8',
);

test('the key screens are walked unless a job asks for the local road by name', () => {
  assert.match(script, /FIRST_RUN_ALLOW_LOCAL_ROAD/, 'the opt-in for the local road is gone');
  assert.doesNotMatch(
    script,
    /process\.env\.FIRST_RUN_REQUIRE_PROVIDER/,
    'the provider road is optional again, so a job that sets nothing skips the key screens',
  );
  assert.match(
    script,
    /const skipKeyScreens = configured && allowLocalRoad;/,
    'skipping the key screens no longer depends on the job asking for the local road',
  );
});

test('a skipped key screen says it was asked for, rather than reporting as a note', () => {
  assert.match(
    script,
    /FIRST_RUN_ALLOW_LOCAL_ROAD=1 was asked for, so the key screens are skipped/,
    'the skip line does not name the flag that caused it',
  );
});

test('the workflows that gate a release do not need to set anything to get the key road', () => {
  for (const name of ['release-verify.yml', 'windows-drive-turn.yml']) {
    const workflow = readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(
      workflow,
      /FIRST_RUN_REQUIRE_PROVIDER/,
      `${name} still sets a flag the walk no longer reads`,
    );
    assert.doesNotMatch(
      workflow,
      /FIRST_RUN_ALLOW_LOCAL_ROAD/,
      `${name} asks for the local road, so it does not test the key`,
    );
  }
});

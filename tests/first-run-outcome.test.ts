import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as outcome from '../scripts/lib/first-run-outcome.mjs';

/*
 * Three faults end the first-run walk and all three are intermittent. Until this file existed they
 * arrived as one red with exit code 1, so the same bug could be investigated three times without
 * anyone noticing. These cases are about the naming, not the plumbing: each fault gets its own
 * outcome from evidence the walk already keeps, an unknown one is not filed under a known name, and
 * a stage that fails once and passes once is a flake rather than a green.
 */

const READY_BLOCK =
  'The main process was blocked for 8.9s, so the window could not repaint or take a click. ' +
  'phase=ready stage=ready runtime=ready.';
const PREPARING_BLOCK =
  'The main process was blocked for 5.4s, so the window could not repaint or take a click. ' +
  'phase=preparing stage=computer runtime=preparing.';

test('a block is read from the app’s own line, with its phase and its length', () => {
  const gaps = outcome.blockedGaps(
    `Preparing local runtime.\n${PREPARING_BLOCK}\n${READY_BLOCK}\n`,
  );
  assert.deepEqual(gaps, [
    { seconds: 5.4, phase: 'preparing', stage: 'computer', runtime: 'preparing' },
    { seconds: 8.9, phase: 'ready', stage: 'ready', runtime: 'ready' },
  ]);
});

/*
 * The walk's own record of what it pressed, in the two shapes that decide the naming. A walk that
 * stopped on the step it pressed leaves that press outstanding; one that pressed its way onward and
 * stopped later did not, and no gap can be blamed on a press that already moved the screen.
 */
const PRESS_STILL_OUTSTANDING = {
  reached: false,
  steps: ['welcome', 'brain'],
  presses: [{ label: 'Continue', step: 'brain' }],
};
const PRESSED_PAST = {
  reached: false,
  steps: ['welcome', 'brain', 'composer', 'voice'],
  presses: [{ label: 'Continue', step: 'brain' }],
};

test('a block at runtime=ready is not folded into a block while the runtime prepares', () => {
  const ready = outcome.classify({ record: READY_BLOCK, walk: PRESS_STILL_OUTSTANDING });
  assert.equal(ready.stage, 'block');
  assert.equal(ready.facts.blockAfterReady, true);
  assert.match(ready.sentence, /blocked for 8\.9s at phase=ready/);
  assert.match(ready.sentence, /after the runtime was ready/);

  const preparing = outcome.classify({ record: PREPARING_BLOCK, walk: PRESS_STILL_OUTSTANDING });
  assert.equal(preparing.stage, 'block');
  assert.equal(preparing.facts.blockAfterReady, false);
  assert.doesNotMatch(preparing.sentence, /after the runtime was ready/);
});

test('the block names the step it stopped on and the press it left outstanding', () => {
  const named = outcome.classify({ record: READY_BLOCK, walk: PRESS_STILL_OUTSTANDING });
  assert.equal(named.stage, 'block');
  assert.equal(named.facts.stoppedStep, 'brain');
  assert.equal(named.facts.pressOutstanding, true);
  assert.match(named.sentence, /stopped on brain/);
  assert.match(named.sentence, /"Continue"/);
});

test('a gap that fired after the walk pressed past it is not blamed on the press', () => {
  /*
   * The no-key voice failure: the walk pressed its way to the composer and stopped on the voice
   * step, and the app's record carries a block from some other moment in the run. A sentence saying
   * the press did not land files that as a block and closes the investigation on a defect that is
   * still open - which is exactly what the 28.4s annotation did on 31 December.
   */
  const named = outcome.classify({ record: READY_BLOCK, walk: PRESSED_PAST });
  assert.notEqual(named.stage, 'block', 'a gap after the press is not the name for this failure');
  assert.equal(named.facts.pressOutstanding, false);
  assert.match(named.sentence, /stopped on voice/, 'the step it did stop on is named');
  assert.match(named.sentence, /blocked for 8\.9s at phase=ready/, 'the block is still named');
  assert.match(named.sentence, /already pressed past that point/);
  assert.match(named.sentence, /That block did not stop the press/);
});

test('a gap with no press before it claims no press', () => {
  const named = outcome.classify({
    record: READY_BLOCK,
    walk: { reached: false, steps: ['welcome'] },
  });
  assert.notEqual(named.stage, 'block');
  assert.match(named.sentence, /stopped on welcome/);
  assert.match(named.sentence, /pressed nothing before it stopped/);
});

test('the free-tier connect is named as itself, and a block beside it is not dropped', () => {
  const named = outcome.classify({
    record: READY_BLOCK,
    walk: { reached: false, timedOutWaitingForModelMs: 120_000, steps: ['welcome', 'brain'] },
  });
  assert.equal(named.stage, 'connect');
  assert.match(named.sentence, /The free tier did not connect/);
  assert.match(named.sentence, /blocked for 8\.9s at phase=ready/, 'the block is still named');
  assert.equal(named.facts.modelTimedOutMs, 120_000);
});

test('the workspace image is named from the sentence the unpacker throws', () => {
  const named = outcome.classify({
    record:
      'A Mute computer image is damaged. Reinstall this build.\nLocal runtime failed. message="A Mute computer image is damaged. Reinstall this build."',
    walk: { reached: false },
  });
  assert.equal(named.stage, 'image');
  assert.match(named.sentence, /workspace image did not install/);
  assert.match(named.sentence, /damaged/);
});

test('a classification that itself fails lands on unclassified, not on a bare 1', () => {
  const hostile = {
    get record(): string {
      throw new Error('the record could not be read');
    },
  };
  const named = outcome.classifySafely(hostile);
  assert.equal(named.stage, 'unclassified');
  assert.match(named.sentence, /could not classify it: the record could not be read/);
  assert.equal(outcome.FIRST_RUN_EXIT[named.stage], 24);
});

test('a failure the check cannot place keeps its own name and its message', () => {
  const named = outcome.classify({ walk: { reached: false }, message: 'Mute exited before chat.' });
  assert.equal(named.stage, 'unclassified');
  assert.match(named.sentence, /does not name yet: Mute exited before chat\./);
});

test('every outcome has its own exit code, and none of them is zero', () => {
  const codes = [
    outcome.FIRST_RUN_EXIT.image,
    outcome.FIRST_RUN_EXIT.block,
    outcome.FIRST_RUN_EXIT.connect,
    outcome.FIRST_RUN_EXIT.unclassified,
    outcome.FIRST_RUN_EXIT.flaked,
  ];
  assert.equal(new Set(codes).size, codes.length, 'two outcomes must not share an exit code');
  assert.equal(outcome.FIRST_RUN_EXIT.reached, 0);
  assert.ok(
    codes.every((code: number) => code > 0),
    'a failure never exits zero',
  );
});

test('a stage that passes first time runs once and is green', async () => {
  let runs = 0;
  const result = await outcome.withRetry('reach chat', async () => {
    runs += 1;
    return 'reached';
  });
  assert.equal(runs, 1);
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.attempts, [{ attempt: 1, result: 'passed' }]);
  assert.equal(result.value, 'reached');
});

test('a stage that fails once and passes once is a flake, with both attempts recorded', async () => {
  let runs = 0;
  const result = await outcome.withRetry('reach chat', async () => {
    runs += 1;
    if (runs === 1) throw new Error('the free tier did not connect');
    return 'reached';
  });
  assert.equal(runs, 2, 'the second attempt is the whole point');
  assert.equal(result.status, 'flaked');
  assert.notEqual(result.status, 'passed');
  assert.deepEqual(
    result.attempts.map((record: { result: string }) => record.result),
    ['failed', 'passed'],
    'the first attempt is written next to the second, not replaced by it',
  );
  const sentence = outcome.flakeSentence(result);
  assert.match(sentence, /Flaked, not green/);
  assert.match(sentence, /failed on attempt 1 and passed on attempt 2/);
  assert.match(sentence, /the free tier did not connect/);
});

test('a stage that fails twice is a fault, after exactly two attempts', async () => {
  let runs = 0;
  const result = await outcome.withRetry('reach chat', async () => {
    runs += 1;
    throw new Error(`attempt ${runs} failed`);
  });
  assert.equal(runs, 2, 'a bounded retry is two attempts and never three');
  assert.equal(result.status, 'failed');
  assert.deepEqual(
    result.attempts.map((record) => record.message ?? ''),
    ['attempt 1 failed', 'attempt 2 failed'],
    'both failures are kept, so a fault and a flake are told apart by the record',
  );
});

/*
 * The wiring, not the lib: an outcome that is classified and then never written is the same silence
 * this whole patch is about. These cases read the walk's own source so a later edit that drops the
 * retry, the artifact or the exit code fails here rather than in a runner two days from now.
 */
const walkSource = readFileSync(
  fileURLToPath(new URL('../scripts/first-run-voice.mjs', import.meta.url)),
  'utf8',
);

test('the walk attempts the stage twice inside one budget', () => {
  assert.match(walkSource, /withRetry\('reach chat'/, 'the walk goes through the bounded retry');
  assert.match(walkSource, /walkDeadline = launchedAt \+ 420_000/, 'the retry shares the budget');
  assert.match(
    walkSource,
    /attemptNumber === 1 \? Math\.round\(remaining \/ 2\) : remaining/,
    'the first attempt takes half, so a second attempt always has time to pass',
  );
});

test('the walk writes the outcome and exits with its code instead of a bare 1', () => {
  assert.match(walkSource, /-outcome\.json/, 'the outcome lands beside the evidence');
  assert.match(
    walkSource,
    /process\.exitCode = result\.exit/,
    'the exit code is the outcome the walk recorded, not a bare 1',
  );
  assert.match(walkSource, /exit: FIRST_RUN_EXIT\.flaked/, 'a flake is not a green');
  assert.match(walkSource, /OUTCOME: \$\{named\.stage\}/, 'the job log carries the sentence');
});

test('the outcome is reported after the app has quit, because the profile is flushed on the quit path', () => {
  const quitAt = walkSource.indexOf('await quit()');
  const reportAt = walkSource.indexOf('if (outcome) await reportOutcome(outcome)');
  assert.ok(quitAt > 0, 'the walk still asks the app to quit');
  assert.ok(
    reportAt > quitAt,
    'the OUTCOME line is written after the quit: read before it, a profile flushed on the quit path reads as missing',
  );
});

test('a profile that failed is not reported as a profile that was taken', () => {
  assert.match(
    walkSource,
    /\/Main thread profile over \\d\+s\\\.\//,
    'only the ranked profile line counts as a profile',
  );
  assert.match(
    walkSource,
    /Main thread profile: the profiler could not be stopped/,
    'the line that says the profiler failed is classified as missing, not as present',
  );
});

test('the exit code is the result on every path, and a flake is visible in the check list', () => {
  assert.match(
    walkSource,
    /classifySafely\(/,
    'the classifier cannot become an uncaught error and a bare exit 1',
  );
  assert.match(
    walkSource,
    /Number\.isInteger\(error\.firstRunExit\) && error\.firstRunExit > 0/,
    'a missing or zero code falls back to unclassified rather than to success',
  );
  const workflow = readFileSync(
    fileURLToPath(new URL('../.github/workflows/windows-build.yml', import.meta.url)),
    'utf8',
  );
  assert.match(
    workflow,
    /::error title=Flaked, not green::/,
    'a flake is annotated where a reader sees it, not only inside the log',
  );
  assert.match(
    workflow,
    /::error title=First run: \$\(\$record\.stage\)::/,
    'a fault names its stage in the check list too',
  );
});

test('the stall phase turns voice input on before it waits for a download the engine refuses', () => {
  const stall = walkSource.slice(walkSource.indexOf("if (phase === 'stall')"));
  const settingsAt = stall.indexOf('/settings/voice');
  // The regex the phase waits on, not the words in its own comment above.
  const barAt = stall.indexOf('Getting the voice ready \\(\\d+%\\)');
  assert.ok(settingsAt > 0, 'the phase goes to Settings, Voice and audio');
  assert.ok(
    settingsAt < barAt,
    'the switch is turned on before the bar is waited on: while voice input is off the engine refuses to download at all',
  );
  assert.match(
    stall,
    /Voice input is off, so nothing was asked for/,
    'a switch that could not be turned on is named as a skipped setup step, not as a broken bar',
  );
  assert.match(
    stall,
    /stall-gate\.json/,
    'and which of the two it found is written to the artifact',
  );
});

/*
 * Which way the first-run check died, named before anyone reads the log.
 *
 * Three faults end this walk and all three are intermittent: the private computer's workspace image
 * failing to install, the app's main process blocking long enough that a click does not land, and
 * the free tier not connecting so the model step offers only its skip. Until now all three arrived
 * as one red with exit code 1 and a sentence about the step the walk stopped on, so the same bug
 * could be investigated three times without anyone noticing - the run that named the block and the
 * run that died at the connect looked the same from the outside.
 *
 * So each gets its own name, its own sentence and its own exit code, and the walk keeps a fourth
 * name for anything it cannot place rather than filing an unknown fault under a known one.
 *
 * A green still means only what the check's own header says: the installed package reached chat on
 * that runner, with no key. It says nothing about a physical microphone, a signed installer, or any
 * platform other than the one the job ran on.
 */

/**
 * The shapes, declared once. `check:scripts` reads this file with `checkJs` on, so these are what
 * make the walk's record and the classifier's answer the same object in the checker as at runtime.
 *
 * @typedef {{ seconds: number, phase: string, stage: string, runtime: string }} BlockedGap
 * @typedef {{ reached?: boolean, steps?: string[], presses?: { label?: string, step?: string }[], timedOutWaitingForModelMs?: number, preparationTimedOutMs?: number, note?: string }} WalkResult
 * @typedef {{ walk?: WalkResult, record?: string, message?: string }} Evidence
 * @typedef {{ attempt: number, result: 'passed' | 'failed', message?: string }} AttemptRecord
 * @typedef {{ stage: string, status: 'passed' | 'flaked' | 'failed', attempts: AttemptRecord[], value?: unknown }} RetryResult
 */

/** Exit codes are the contract with the workflow, so they are named rather than written inline. */
export const FIRST_RUN_EXIT = {
  reached: 0,
  /** The workspace image did not install. Nothing after it can run. */
  image: 21,
  /** The main process held the loop, so a click did not land. */
  block: 22,
  /** The model step offered only its skip and the free tier never answered. */
  connect: 23,
  /** A failure this check cannot place. Kept separate so it is not filed under a known one. */
  unclassified: 24,
  /** Failed once, passed once. Not green, and not a fault either. */
  flaked: 25,
};

/*
 * The app's own line, written by `watchEventLoop` in desktop/main/main.mjs. It names the length and
 * the phase the gap started in, and the runtime phase because a block after the runtime is ready is
 * a different phase from one while it prepares: on 31 December the ready-phase blocks were 8.9 s
 * and the preparing-phase ones 5.4 s and 11.9 s, and folding them together would aim one fix at two
 * faults.
 */
const BLOCKED =
  /The main process was blocked for ([\d.]+)s[^.]*\.\s*phase=(\S+) stage=(\S+) runtime=(\S+)\./g;

/*
 * The two sentences `prepareImage` throws when an image is unusable, plus the runtime's own failure
 * line. They are matched together because either alone is a symptom: the sentence says what went
 * wrong, the failure line says the runtime never came up.
 */
const IMAGE_FAILURES = [
  /A Mute computer image is damaged[^.]*\./,
  /The loaded Mute image does not match its manifest\./,
  /Local runtime failed\.[^\n]*/,
];

/**
 * @param {string} [record]
 * @returns {BlockedGap[]}
 */
export function blockedGaps(record = '') {
  return [...String(record).matchAll(BLOCKED)].map((match) => ({
    seconds: Number(match[1]),
    phase: match[2],
    stage: match[3],
    runtime: match[4],
  }));
}

/**
 * Name the outcome from the evidence the walk already keeps.
 *
 * The order is deliberate and it is the order of what ended the run, not of what looks worst: the
 * walk's own terminal reason first, because that is what stopped it, then the app's record, then the
 * image. Every other piece of evidence found is kept in `facts` and named in the sentence rather
 * than dropped - a run that shows both a connect timeout and a block is reported as the connect
 * with the block beside it, because guessing which caused the other is how one bug becomes three
 * investigations.
 */
/**
 * @param {{ walk?: WalkResult, record?: string, message?: string }} [evidence]
 * @returns {{ stage: string, facts: Record<string, unknown>, sentence: string }}
 */
export function classify({ walk, record = '', message = '' } = {}) {
  const blocks = blockedGaps(record);
  const modelTimedOutMs = Number(walk?.timedOutWaitingForModelMs ?? 0);
  const facts = {
    modelTimedOutMs,
    blocks,
    blockAfterReady: blocks.some((gap) => gap.runtime === 'ready'),
    steps: walk?.steps ?? [],
    presses: walk?.presses?.length ?? 0,
    preparationTimedOutMs: walk?.preparationTimedOutMs ?? 0,
  };
  const worst = blocks.slice().sort((left, right) => right.seconds - left.seconds)[0];
  const image = IMAGE_FAILURES.map((pattern) => record.match(pattern)?.[0]).find(Boolean);

  if (modelTimedOutMs)
    return {
      stage: 'connect',
      facts,
      sentence:
        `The free tier did not connect: the model step offered only "Continue without a model" ` +
        `and the free tier did not answer within ${Math.round(modelTimedOutMs / 60_000)} minutes, ` +
        `so the walk stopped there.` +
        (worst
          ? ` The app's record also shows the main process blocked for ${worst.seconds}s at ` +
            `phase=${worst.phase} runtime=${worst.runtime}.`
          : ''),
    };

  if (worst)
    return {
      stage: 'block',
      facts,
      sentence:
        `The app's main process was blocked for ${worst.seconds}s at phase=${worst.phase} ` +
        `stage=${worst.stage} runtime=${worst.runtime}, so the window could not repaint or take a ` +
        `click and the walk's press did not land.` +
        (worst.runtime === 'ready'
          ? ' That block happened after the runtime was ready, which is a different phase from a block while it prepares.'
          : ''),
    };

  if (image)
    return {
      stage: 'image',
      facts,
      sentence:
        `The private computer's workspace image did not install: ${image} Nothing after it can ` +
        'run, so the walk never had a chat window to reach.',
    };

  return {
    stage: 'unclassified',
    facts,
    sentence: `The walk stopped for a reason this check does not name yet: ${message || 'no message'}`,
  };
}

/**
 * `classify`, but a classification that fails must not become a bare exit 1.
 *
 * The catch in the walk no longer rethrows, so the exit code is the result on every path. That makes
 * the classifier itself a place a failure could escape: a record that is not a string, a walk result
 * that is null. Anything it cannot place is `unclassified` with exit 24, which is a named outcome
 * rather than an uncaught error.
 */
/**
 * @param {Evidence} [evidence]
 * @returns {{ stage: string, facts: Record<string, unknown>, sentence: string }}
 */
export function classifySafely(evidence) {
  try {
    return classify(evidence);
  } catch (error) {
    return {
      stage: 'unclassified',
      facts: {},
      sentence: `The walk failed and this check could not classify it: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

/**
 * Run one stage twice at most, and say which of the two things happened.
 *
 * The thing that makes a flake a flake is that it passes on the second attempt, and nothing was
 * capturing that: a single failure was reported as a red and the second attempt never happened. A
 * stage that fails twice is a fault; a stage that fails once and passes once is a flake, which is a
 * different report and must not be a green.
 */
/**
 * @param {string} stage
 * @param {(index: number, records: AttemptRecord[]) => Promise<unknown>} attempt
 * @param {{ attempts?: number }} [options]
 * @returns {Promise<RetryResult>}
 */
export async function withRetry(stage, attempt, { attempts = 2 } = {}) {
  /** @type {AttemptRecord[]} */
  const records = [];
  for (let index = 1; index <= attempts; index += 1) {
    try {
      const value = await attempt(index, records);
      records.push({ attempt: index, result: 'passed' });
      return { stage, status: records.length > 1 ? 'flaked' : 'passed', attempts: records, value };
    } catch (error) {
      records.push({
        attempt: index,
        result: 'failed',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { stage, status: 'failed', attempts: records };
}

/** One sentence for the job log and for the artifact, whichever stage it came from. */
/**
 * @param {RetryResult} result
 * @returns {string}
 */
export function flakeSentence(result) {
  const { stage, attempts } = result;
  const first = attempts.find((record) => record.result === 'failed');
  return (
    `Flaked, not green: ${stage} failed on attempt 1 and passed on attempt ${attempts.length}` +
    `${first?.message ? ` (${first.message})` : ''}. A second attempt that passes is not a fault, ` +
    'and it is not evidence the run was clean either.'
  );
}

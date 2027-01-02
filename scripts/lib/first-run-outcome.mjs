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
 * @typedef {{ stoppedStep?: string, lastPress?: { label?: string, step?: string }, pressOutstanding: boolean }} WalkPlace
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
const BLOCKED = /The main process's timer arrived ([\d.]+)s late\.([^\n]*)/g;
/*
 * Lines written before the stamp existed say "was blocked for" and carry no `shape`. They are read
 * and reported, and they are not counted as blocks: a build without the monotonic clock cannot say
 * whether its timer was late because the thread was busy or because the clock stepped, and counting
 * them is how a wall-clock step became a 9.5 s block in the first place.
 */
const LEGACY_BLOCKED =
  /The main process was blocked for ([\d.]+)s[^.]*\.\s*phase=(\S+) stage=(\S+) runtime=(\S+)\./g;

const field = (line, name) => new RegExp(`${name}=(\\S+?)\\.?(?:\\s|$)`).exec(line)?.[1];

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
/**
 * Whether a profile was taken, from the startup record alone.
 *
 * The ranked summary is the line that proves one exists. The two other profile lines say the
 * opposite, and one of them starts `Main thread profile:` - a looser pattern reads a failure to
 * stop the profiler as a profile that was taken, which is how a report ends up claiming the one
 * thing it was added to prove. The head carries its window when the profiler knows when it started
 * (`over 29s from 2027-01-02T04:15:38.042Z.`), and that is the shape the app writes now, so both
 * shapes count as taken and neither failure line does.
 */
export function profileTaken(record = '') {
  return /Main thread profile over \d+s(?: from [^.]+)?\./.test(record);
}

export function blockedGaps(record = '') {
  const text = String(record);
  return [
    ...[...text.matchAll(BLOCKED)].map((match) => ({
      seconds: Number(match[1]),
      phase: field(match[2], 'phase'),
      stage: field(match[2], 'stage'),
      runtime: field(match[2], 'runtime'),
      shape: field(match[2], 'shape') ?? 'unmeasured',
    })),
    ...[...text.matchAll(LEGACY_BLOCKED)].map((match) => ({
      seconds: Number(match[1]),
      phase: match[2],
      stage: match[3],
      runtime: match[4],
      shape: 'unmeasured',
    })),
  ];
}

/**
 * Where the walk stopped, and whether it left a press outstanding there.
 *
 * A press is outstanding when the walk stopped on the step it pressed: nothing moved after it. That
 * is the only thing the walk's own record can say about a click, and it is what separates a press
 * that did not land from a step that failed for its own reason. `steps` can hold the empty string
 * while the page has not named itself yet, so the last step with a name is the one reported.
 */
/**
 * @param {WalkResult} [walk]
 * @returns {WalkPlace}
 */
export function walkPlace(walk = {}) {
  const steps = Array.isArray(walk?.steps) ? walk.steps.filter((step) => Boolean(step)) : [];
  const presses = Array.isArray(walk?.presses) ? walk.presses : [];
  const lastPress = presses.at(-1);
  const stoppedStep = steps.at(-1);
  const pressOutstanding = Boolean(
    lastPress && lastPress.step && stoppedStep && lastPress.step === stoppedStep,
  );
  return { stoppedStep, lastPress, pressOutstanding };
}

/*
 * A gap, said beside a stopping reason it did not cause.
 *
 * The app's line carries a length and a phase and nothing that ties it to a press, so on its own it
 * says only that the loop was held at some point during the run. It explains a click that did not
 * land and it explains nothing else. A gap that fired after the walk had already pressed past its
 * last press cannot be the reason that press failed, and saying it was is how a voice failure gets
 * filed as a block and stops being investigated - which is what this check did to the no-key voice
 * control on 31 December, when a 28.4s gap in one run was read as the cause of a control that a
 * deterministic flag had kept off the page.
 */
/**
 * @param {BlockedGap} gap
 * @param {WalkPlace} place
 * @returns {string}
 */
function besideSentence(gap, place) {
  const said =
    ` The app's record also shows the main process blocked for ${gap.seconds}s at ` +
    `phase=${gap.phase} stage=${gap.stage} runtime=${gap.runtime}`;
  if (place.pressOutstanding)
    return (
      `${said}, and the walk stopped on the step where it pressed ` +
      `${JSON.stringify(place.lastPress?.label)}, so that press was still outstanding and the block ` +
      `is named beside the reason above rather than as the cause.`
    );
  if (!place.lastPress)
    return `${said}, and the walk had pressed nothing before it stopped, so nothing here ties that block to a press.`;
  return (
    `${said}, but the walk had already pressed past that point: it pressed ` +
    `${JSON.stringify(place.lastPress.label)} on ${place.lastPress.step} and stopped on ` +
    `${place.stoppedStep ?? 'a step it could not name'}. That block did not stop the press; whether ` +
    `it also stalled the step the walk stopped on is not something this check can tell from the record.`
  );
}

/**
 * Name the outcome from the evidence the walk already keeps.
 *
 * The order is the order of what ended the run, and the gap is the one piece of evidence that cannot
 * name a cause by itself: the app's line says the loop was held, not which click it held. So a gap is
 * the named cause only when the walk's own record shows the press it stopped on was still
 * outstanding; otherwise it is carried beside the reason that did stop the walk, with the sentence
 * saying which of the two the check can actually see. The connect timeout, the image and the walk's
 * own message come first in the other direction because each of them is something the walk watched
 * happen, and every piece of evidence found is still named in `facts` rather than dropped.
 */
/**
 * @param {{ walk?: WalkResult, record?: string, message?: string }} [evidence]
 * @returns {{ stage: string, facts: Record<string, unknown>, sentence: string }}
 */
export function classify({ walk, record = '', message = '' } = {}) {
  const gaps = blockedGaps(record);
  /*
   * A clock step is a gap, and it is not a block.
   *
   * `shape=clock-step` means the wall clock moved and the monotonic clock did not: the timer was
   * handed the wrong time and the thread was idle. Counting it as a block is the defect the stamp
   * was built to end, and it survived in the parser for one round - the gate fed a clock-step line
   * to this function and got a 9.5 s block back. So the counts and the sentence are built from
   * `blocks` alone, and everything else is kept beside it where it can still be read.
   */
  const blocks = gaps.filter((gap) => gap.shape === 'clocks-agree');
  const clockSteps = gaps.filter((gap) => gap.shape === 'clock-step');
  const unmeasured = gaps.filter((gap) => gap.shape === 'unmeasured');
  const modelTimedOutMs = Number(walk?.timedOutWaitingForModelMs ?? 0);
  const place = walkPlace(walk);
  const facts = {
    modelTimedOutMs,
    blocks,
    clockSteps,
    unmeasured,
    blockAfterReady: blocks.some((gap) => gap.runtime === 'ready'),
    steps: walk?.steps ?? [],
    presses: walk?.presses?.length ?? 0,
    preparationTimedOutMs: walk?.preparationTimedOutMs ?? 0,
    stoppedStep: place.stoppedStep,
    pressOutstanding: place.pressOutstanding,
    lastPress: place.lastPress,
  };
  const worst = blocks.slice().sort((left, right) => right.seconds - left.seconds)[0];
  const image = IMAGE_FAILURES.map((pattern) => record.match(pattern)?.[0]).find(Boolean);
  const stopped = place.stoppedStep ? ` on ${place.stoppedStep}` : '';
  const beside = worst ? besideSentence(worst, place) : '';
  /* A message from the walk that already ends its own sentence is not given a second stop. */
  const why = message ? (/[.!?]$/.test(message) ? message : `${message}.`) : 'no message.';
  const pressed = place.lastPress
    ? ` The last press was ${JSON.stringify(place.lastPress.label)} on ${place.lastPress.step}` +
      (place.pressOutstanding
        ? ', and the walk was still on that step when it stopped.'
        : ', and the walk stopped on a later step.')
    : '';

  if (worst && place.pressOutstanding)
    return {
      stage: 'block',
      facts,
      sentence:
        `The app's main process was blocked for ${worst.seconds}s at phase=${worst.phase} ` +
        `stage=${worst.stage} runtime=${worst.runtime}, so the window could not repaint or take a ` +
        `click. The walk stopped${stopped} with its press there still outstanding: it pressed ` +
        `${JSON.stringify(place.lastPress?.label)} and the screen did not move.` +
        (worst.runtime === 'ready'
          ? ' That block happened after the runtime was ready, which is a different phase from a block while it prepares.'
          : ''),
    };

  if (modelTimedOutMs)
    return {
      stage: 'connect',
      facts,
      sentence:
        `The free tier did not connect: the model step offered only "Continue without a model" ` +
        `and the free tier did not answer within ${Math.round(modelTimedOutMs / 60_000)} minutes, ` +
        `so the walk stopped${stopped || ' there'}.` +
        beside,
    };

  if (image)
    return {
      stage: 'image',
      facts,
      sentence:
        `The private computer's workspace image did not install: ${image} Nothing after it can ` +
        `run, so the walk never had a chat window to reach.` +
        beside,
    };

  return {
    stage: 'unclassified',
    facts,
    sentence:
      `The walk stopped${stopped || ' without naming a step'} for a reason this check does not ` +
      `name yet: ${why}` +
      pressed +
      beside,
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

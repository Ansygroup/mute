// The walk's vocabulary, declared here for the same reason `browser-driver.d.mts` and
// `first-run-keyless.d.mts` are: the module is JavaScript, the tests are TypeScript, and this is the
// surface the tests read. Declaring it is also what removes the `@ts-expect-error` the test needed
// while the import had no type at all - a directive that would have gone on silencing the import
// after the first field was renamed under it.
export type FirstRunStage = 'image' | 'block' | 'connect' | 'unclassified';

export interface BlockedGap {
  seconds: number;
  phase: string;
  stage: string;
  runtime: string;
  /**
   * What the gap's own line says it was: `clocks-agree` (both clocks moved together, so the thread
   * was blocked or the process was not scheduled), `clock-step` (the wall moved alone, so nothing
   * was blocked), or `unmeasured` for a line from a build that predates the monotonic stamp.
   */
  shape: 'clocks-agree' | 'clock-step' | 'unmeasured';
}

/** A press the walk made, as the walk recorded it. */
export interface WalkPress {
  label?: string;
  step?: string;
}

export interface OutcomeFacts {
  modelTimedOutMs: number;
  /** Gaps that can be a block: `shape=clocks-agree` only. */
  blocks: BlockedGap[];
  /** Gaps whose own line says the wall clock moved alone. Recorded, never counted. */
  clockSteps: BlockedGap[];
  /** Gaps from builds without the stamp, which cannot say which of the two they were. */
  unmeasured: BlockedGap[];
  blockAfterReady: boolean;
  steps: string[];
  presses: number;
  preparationTimedOutMs: number;
  /** The step the walk stopped on, and absent when it could not name one. */
  stoppedStep?: string;
  /** Whether the walk had just pressed that same step, which is what a block has to be read against. */
  pressOutstanding: boolean;
  /** The press the walk made last, so the sentence can quote what it pressed. */
  lastPress?: WalkPress;
}

export interface Outcome {
  stage: FirstRunStage;
  facts: OutcomeFacts;
  sentence: string;
}

export interface AttemptRecord {
  attempt: number;
  result: 'passed' | 'failed';
  message?: string;
}

export interface RetryResult<Value> {
  stage: string;
  status: 'passed' | 'flaked' | 'failed';
  attempts: AttemptRecord[];
  value?: Value;
}

export interface FirstRunEvidence {
  walk?: {
    reached?: boolean;
    steps?: string[];
    presses?: WalkPress[];
    timedOutWaitingForModelMs?: number;
    preparationTimedOutMs?: number;
    note?: string;
  };
  record?: string;
  message?: string;
}

/** The exit codes the workflow reads: one per outcome, and a failure never exits zero. */
export const FIRST_RUN_EXIT: Record<FirstRunStage, number> & { reached: number; flaked: number };

/**
 * Whether the startup record shows a profile that was taken.
 *
 * The ranked summary is the only line that proves one exists; the two other profile lines say the
 * opposite, and the head carries the window it was measured over when the profiler knows when it
 * started.
 */
export function profileTaken(record?: string): boolean;

export function blockedGaps(record?: string): BlockedGap[];

export function classify(evidence?: FirstRunEvidence): Outcome;

/** `classify`, but a classification that fails lands on `unclassified` rather than a bare exit 1. */
export function classifySafely(evidence?: FirstRunEvidence): Outcome;

export function withRetry<Value>(
  stage: string,
  attempt: (index: number, records: AttemptRecord[]) => Promise<Value>,
  options?: { attempts?: number },
): Promise<RetryResult<Value>>;

/** One sentence for a stage that failed once and passed once. */
export function flakeSentence(result: RetryResult<unknown>): string;

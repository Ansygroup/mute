// The shape of scheduling-verdict.mjs: whose fault a stalled window was. Keep in step with the
// module - the declarations guard compares them, and the test's own calls are the contract.
export type HeartbeatGap = { gapMs: number };
export type Starvation = {
  gaps: HeartbeatGap[];
  totalMs: number;
  count: number;
  intervalMs: number;
};
export type Window = { from: number; to: number };
export type VerdictCause = 'environment' | 'idle-alone' | 'app' | 'unknown';
export type SchedulingVerdict = { cause: VerdictCause; sentence: string };
export declare function harnessStarvation(
  gaps: HeartbeatGap[],
  options?: { intervalMs?: number; thresholdMs?: number },
): Starvation;
export declare function overlapMs(appIdle: Window[], harnessLost: Window[]): number;
export declare function schedulingVerdict(input?: {
  busyMs?: number;
  idleMs?: number;
  harnessLostMs?: number;
  sharedMs?: number;
}): SchedulingVerdict;

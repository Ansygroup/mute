// The shape of gap-split.mjs: the split between a gap where the loop was running and one where the
// loop was never given its timer. Keep in step with the module - the declarations guard compares them.
export type Gap = { from: string; to: string };
export type SplitGap = {
  from: string;
  to: string;
  ms: number;
  busyMs: number;
  idleMs: number;
  label: string;
};
export type GapSplit = {
  measured: boolean;
  reportedMs: number;
  busyMs: number;
  idleMs: number;
  gaps: SplitGap[];
};
export declare function splitGaps(
  profile: {
    nodes?: unknown[];
    samples?: number[];
    timeDeltas?: number[];
    startTime?: number;
  } | null,
  input: { fromMs: number; gaps: Gap[] },
): GapSplit;
export declare function gapSplitSentence(split: GapSplit | null | undefined): string;

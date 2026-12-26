// The shape of render-deadline.mjs, so the typecheck checks the module rather than trusting a cast
// in the test that imports it. Keep this beside the .mjs and in step with it: a signature here that
// drifts from the module turns a compile error into a test that asserts the wrong shape.
export declare const RENDER_GRACE_MS: number;
export declare const RENDER_CAP_MS: number;
export declare const RENDER_GRACE_CEILING_MS: number;

export type RenderVerdictInput = {
  listened: boolean;
  listeningAt?: number;
  openedAt: number;
  now: number;
  graceMs?: number;
  capMs?: number;
  ceilingMs?: number;
};

export type RenderVerdict = {
  verdict: 'wait' | 'fail';
  listened: boolean;
  waitedMs: number;
  sinceListeningMs?: number;
};

export declare function renderGraceMs(input: {
  listeningAt?: number;
  openedAt: number;
  graceMs?: number;
  ceilingMs?: number;
}): number;
export declare function renderVerdict(input: RenderVerdictInput): RenderVerdict;
export declare function renderFailureMessage(input: {
  listened: boolean;
  waitedMs: number;
  sinceListeningMs?: number;
}): string;

export declare function startupRecordLine(reason: string): string;

// The shape of render-deadline.mjs, so the typecheck checks the module rather than trusting a cast
// in the test that imports it. Keep this beside the .mjs and in step with it: a signature here that
// drifts from the module turns a compile error into a test that asserts the wrong shape.
export declare const RENDER_CAP_MS: number;
export declare const RENDER_SILENCE_MS: number;

export type RenderVerdictInput = {
  listened: boolean;
  listeningAt?: number;
  openedAt: number;
  now: number;
  servedAt?: number;
  silenceMs?: number;
  capMs?: number;
};

export type RenderVerdict = {
  verdict: 'wait' | 'fail';
  listened: boolean;
  waitedMs: number;
  silentMs?: number;
  served?: boolean;
  servedAgoMs?: number;
};

export declare function renderVerdict(input: RenderVerdictInput): RenderVerdict;
export declare function renderFailureMessage(input: {
  listened: boolean;
  waitedMs: number;
  silentMs?: number;
  served?: boolean;
  servedAgoMs?: number;
}): string;

export declare function startupRecordLine(reason: string): string;

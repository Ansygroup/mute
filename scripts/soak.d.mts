// The helpers the soak test reads out of the script. The script itself runs under plain node in the
// Workflow, so it stays JavaScript; this file is only what the type checker needs to see.
export const threadIdFrom: (state: unknown) => string | undefined;
export const plannedExchanges: (minutes: number, everyMs: number) => number;
export const answerFloor: number;
export const legVerdict: (
  planned: number,
  sent: number,
  ok: number,
  quota?: number,
) => { code: number; reason: 'invalid' | 'product' | 'quota' | 'ok' };
export const quotaRefusals: (text: string) => number[];
export const turnOutcome: (
  text: string,
  previousText: string | undefined,
  refused: number,
) => 'ok' | 'quota' | 'repeat';
export const refusalsIn: (refusals: number[], startedAt: number, endedAt: number) => number;
export const MODEL_FAILURE: RegExp;
export const PROVIDER_REFUSAL: RegExp;
export const capabilityOutcome: (row: {
  answer?: unknown;
  error?: unknown;
  ms?: number;
  intervalMs?: number;
  expect?: RegExp;
}) => {
  outcome: 'pass' | 'fail' | 'not tested';
  reason?: string;
  code?: string;
  slow?: boolean;
  ms?: number;
  answer?: string;
  error?: string;
};
export const errorDetail: (error: unknown) => string;

export type ContinuityCase =
  | 'killed-mid-task'
  | 'hung-tool'
  | 'quota-exhausted'
  | 'provider-failed'
  | 'parallel-with-owner-message';

export interface ContinuityResult {
  resumed: boolean;
  ownerTold: boolean;
  actionRanTwice: boolean;
}

export interface ContinuityVerdict {
  passed: boolean;
  failures: string[];
}

export interface ContinuitySummary {
  passed: number;
  failed: number;
  failuresByCase: Partial<Record<ContinuityCase, string[]>>;
}

export const continuityCases: ContinuityCase[] = [
  'killed-mid-task',
  'hung-tool',
  'quota-exhausted',
  'provider-failed',
  'parallel-with-owner-message',
];

export function continuityVerdict(result: ContinuityResult): ContinuityVerdict {
  const failures: string[] = [];
  if (!result.resumed) failures.push('The work did not resume.');
  if (!result.ownerTold) failures.push('The owner was not told.');
  if (result.actionRanTwice) failures.push('An action ran twice.');
  return { passed: failures.length === 0, failures };
}

export function summariseContinuity(
  results: Partial<Record<ContinuityCase, ContinuityResult>>,
): ContinuitySummary {
  const summary: ContinuitySummary = { passed: 0, failed: 0, failuresByCase: {} };
  for (const name of continuityCases) {
    const result = results[name];
    if (!result) continue;
    const verdict = continuityVerdict(result);
    if (verdict.passed) summary.passed += 1;
    else {
      summary.failed += 1;
      summary.failuresByCase[name] = verdict.failures;
    }
  }
  return summary;
}

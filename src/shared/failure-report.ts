export interface FailureReportInput {
  cause: string;
  lastPoint: string;
  tried: string[];
  needed?: string;
}

export interface FailureReport {
  cause: string;
  lastPoint: string;
  tried: string[];
  needed: string;
}

export function failureReport(input: FailureReportInput): FailureReport {
  const cause = input.cause.trim();
  const lastPoint = input.lastPoint.trim();
  if (cause === '') throw new Error('A failure report needs its cause.');
  if (lastPoint === '') throw new Error('A failure report needs the last point the work reached.');
  return {
    cause,
    lastPoint,
    tried: input.tried.map((step) => step.trim()).filter((step) => step !== ''),
    needed: (input.needed ?? '').trim() || 'Nothing. This report needs no decision from you.',
  };
}

export function reportText(report: FailureReport): string {
  const tried =
    report.tried.length === 0
      ? 'Nothing was tried.'
      : report.tried.map((step) => `- ${step}`).join('\n');
  return [
    `Cause: ${report.cause}`,
    `Last point reached: ${report.lastPoint}`,
    'Tried:',
    tried,
    `Needed from you: ${report.needed}`,
  ].join('\n');
}

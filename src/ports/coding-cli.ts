export type CodingCliImplementer = 'claude' | 'codex';

export interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface ProcessOptions {
  cwd?: string;
  input?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
}

export type ProcessRun = (
  command: string,
  args: string[],
  options?: ProcessOptions,
) => Promise<ProcessResult>;

export interface CodingCliRun {
  implementer: CodingCliImplementer;
  brief: string;
  cwd: string;
  readOnly: boolean;
  timeoutMs?: number;
}

export interface CodingCliOutcome {
  implementer: CodingCliImplementer;
  exitCode: number;
  finalMessage: string;
  durationMs: number;
  touchedFiles: string[];
  diff: string;
  commitDetected: boolean;
  readOnlyViolation: boolean | null;
  timedOut: boolean;
}

export interface CodingCli {
  detect(signal?: AbortSignal): Promise<CodingCliImplementer[]>;
  run(input: CodingCliRun, signal?: AbortSignal): Promise<CodingCliOutcome>;
}

export interface SandboxSample {
  tokenFiles?: string[];
  leftoverServers?: number[];
  newPorts?: number[];
  filesScanned?: number;
  durationMs?: number;
}

export function sandboxVerdict(sample: SandboxSample, problems: string[]): 'pass' | 'fail' | 'blocked';

// The exports the coverage test reads out of the script. The script runs under plain node in the
// rollup job, so it stays JavaScript; this file is only what the type checker needs to see.
export interface ShardResult {
  state: 'missing' | 'ran' | 'nothing' | 'unreadable';
  tests: number;
  reason: string;
}
export interface Coverage {
  ok: boolean;
  problems: string[];
  summary: string[];
}
export const readShard: (directory: string) => ShardResult;
export const coverage: (artifacts: string, shards: number, mode: 'run' | 'files') => Coverage;

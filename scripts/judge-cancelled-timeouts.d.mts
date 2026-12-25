// The judge is a script, so the functions the tests import are declared here.
// Declaring them keeps the whole module from being checked as JavaScript.
export declare const DEFAULT_GRACE_SECONDS: number;

export type Job = {
  name: string;
  conclusion: string;
  started_at: string | null;
  completed_at: string | null;
};

export declare function ceilingsFrom(workflow: string): Map<string, number>;
export declare function ceilingFor(jobName: string, ceilings: Map<string, number>): number | null;
export declare function ranSeconds(job: {
  started_at: string | null;
  completed_at: string | null;
}): number | null;
export declare function timeoutsFrom(
  jobs: Job[],
  ceilings: Map<string, number>,
  graceSeconds?: number,
): { name: string; ranSeconds: number; ceilingMinutes: number }[];

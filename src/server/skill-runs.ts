/**
 * Counts skill runs, so "how many skills actually ran" is a number to read instead of a claim.
 *
 * A guide that is listed or read is not a run: a run is the turn that loaded the guide and
 * Then finished, and its time is measured from the load to the end of that turn.
 * Kept in memory like the request tallies: the shape of the last process lifetime, not history.
 */
export type SkillSource = 'library' | 'learned';

export type SkillRun = {
  name: string;
  source: SkillSource;
  succeeded: boolean;
  durationMs: number;
};

/** What one guide came to, counted without keeping every run. */
export type SkillRunTally = {
  runs: number;
  succeeded: number;
  failed: number;
  totalMs: number;
};

export const skillRunTallies = new Map<string, SkillRunTally>();

/** The one line a run writes: which guide, from where, how it ended, how long it took. */
export function formatSkillRun(run: SkillRun): string {
  return `[skill] ${run.name} source=${run.source} ok=${run.succeeded ? 1 : 0} ms=${Math.round(run.durationMs)}`;
}

/** A library guide and a learned guide of the same name are two different things to count. */
export function recordSkillRun(
  run: SkillRun,
  log: (line: string) => void = (line) => console.log(line),
): SkillRunTally {
  const key = `${run.source}:${run.name}`;
  const tally = skillRunTallies.get(key) ?? { runs: 0, succeeded: 0, failed: 0, totalMs: 0 };
  tally.runs += 1;
  if (run.succeeded) tally.succeeded += 1;
  else tally.failed += 1;
  tally.totalMs += run.durationMs;
  skillRunTallies.set(key, tally);
  log(formatSkillRun(run));
  return tally;
}

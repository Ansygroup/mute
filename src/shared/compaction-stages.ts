export type Stage = 'none' | 'trim-results' | 'summarise-turns' | 'full';

const ORDER: readonly Stage[] = ['none', 'trim-results', 'summarise-turns', 'full'];

/** The share of the context window at which each stage starts. A starting point, not a measurement. */
export const STAGE_AT = { 'trim-results': 0.6, 'summarise-turns': 0.75, full: 0.9 } as const;

/**
 * Queue item K7: compact earlier, in stages. Trimming large tool results comes first because it
 * loses the least, then older turns are summarised, then the whole context is compacted. An
 * unusable limit or usage is treated as full: a lost turn costs more than a hard compaction.
 */
export function compactionStage(used: number, limit: number): Stage {
  if (!(limit > 0) || !Number.isFinite(used) || used < 0) return 'full';
  const share = used / limit;
  if (share >= STAGE_AT.full) return 'full';
  if (share >= STAGE_AT['summarise-turns']) return 'summarise-turns';
  if (share >= STAGE_AT['trim-results']) return 'trim-results';
  return 'none';
}

/** A run never steps back to a lighter stage once it compacted harder. */
export function escalate(current: Stage, wanted: Stage): Stage {
  return ORDER.indexOf(wanted) > ORDER.indexOf(current) ? wanted : current;
}

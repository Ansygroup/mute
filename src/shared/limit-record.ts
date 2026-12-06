export type LimitKind =
  | 'egress'
  | 'budget'
  | 'filesystem'
  | 'shell-timeout'
  | 'process'
  | 'output'
  | 'secret'
  | 'request';

export interface LimitRecord {
  taskId: string;
  limit: LimitKind;
  reason: string;
  at: number;
}

export function limitRecord(
  taskId: string,
  limit: LimitKind,
  reason: string,
  at: number,
): LimitRecord {
  if (taskId.trim() === '') throw new Error('A limit record needs the task it belongs to.');
  if (reason.trim() === '') throw new Error('A limit record needs the reason it stopped the work.');
  return { taskId, limit, reason: reason.trim(), at };
}

function key(record: LimitRecord): string {
  return `${record.taskId}\u0000${record.limit}\u0000${record.reason}`;
}

export function newRecords(previous: LimitRecord[], next: LimitRecord[]): LimitRecord[] {
  const seen = new Set(previous.map(key));
  const added: LimitRecord[] = [];
  for (const record of next) {
    const recordKey = key(record);
    if (seen.has(recordKey)) continue;
    seen.add(recordKey);
    added.push(record);
  }
  return added;
}

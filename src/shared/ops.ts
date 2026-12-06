// The planning half of operations: a rollup, alerts, a backup schedule, cost allocation, a forecast.
// Nothing here probes a service, sends an alert or moves money.
// Every number out of here is either read from the caller's checks or marked estimated.

export type CheckStatus = 'up' | 'degraded' | 'down';

export interface ServiceCheck {
  name: string;
  status: CheckStatus;
  latencyMs?: number;
  source: string;
}

export interface StatusRollup {
  overall: CheckStatus | 'unknown';
  counts: { up: number; degraded: number; down: number };
  slowest: { name: string; latencyMs: number } | null;
  sources: string[];
}

export interface AlertRule {
  service: string;
  when: 'down' | 'degraded';
  minMinutes: number;
  channel: string;
}

export interface Alert {
  service: string;
  severity: 'page' | 'notice';
  message: string;
  channel: string;
}

export interface BackupTarget {
  name: string;
  source: string;
}

export interface BackupEntry {
  target: string;
  everyHours: number;
  copiesKept: number;
  restoreTestEveryDays: number;
}

export interface Share {
  owner: string;
  share: number;
}

export interface Allocation {
  owner: string;
  usd: number;
}

export interface Forecast {
  history: number[];
  slopePerDay: number;
  next: number;
  estimated: true;
  source: string;
  note: string;
}

export function rollupStatus(checks: readonly ServiceCheck[]): StatusRollup {
  const counts = { up: 0, degraded: 0, down: 0 };
  const seen = new Set<string>();
  let slowest: StatusRollup['slowest'] = null;
  for (const check of checks) {
    if (!check.name.trim()) throw new Error('Every check needs a service name.');
    if (seen.has(check.name))
      throw new Error(`A service can be checked once per rollup: ${check.name}.`);
    seen.add(check.name);
    if (!check.source.trim())
      throw new Error(`Every check needs the page or probe it came from: ${check.name}.`);
    counts[check.status] += 1;
    if (check.latencyMs !== undefined && (slowest === null || check.latencyMs > slowest.latencyMs))
      slowest = { name: check.name, latencyMs: check.latencyMs };
  }
  const overall: StatusRollup['overall'] = !checks.length
    ? 'unknown'
    : counts.down
      ? 'down'
      : counts.degraded
        ? 'degraded'
        : 'up';
  return {
    overall,
    counts,
    slowest,
    sources: [...new Set(checks.map((check) => check.source))],
  };
}

export function alertsFrom(options: {
  checks: readonly ServiceCheck[];
  rules: readonly AlertRule[];
}): Alert[] {
  const { checks, rules } = options;
  for (const rule of rules) {
    if (!Number.isInteger(rule.minMinutes) || rule.minMinutes < 1)
      throw new Error(`An alert rule needs at least one minute: ${rule.service}.`);
    if (!rule.channel.trim()) throw new Error(`An alert rule needs a channel: ${rule.service}.`);
  }
  const alerts: Alert[] = [];
  for (const rule of rules) {
    const check = checks.find((candidate) => candidate.name === rule.service);
    if (!check) continue;
    if (check.status !== rule.when) continue;
    alerts.push({
      service: check.name,
      severity: check.status === 'down' ? 'page' : 'notice',
      message: `${check.name} is ${check.status} after ${rule.minMinutes} minutes, per ${check.source}.`,
      channel: rule.channel,
    });
  }
  return alerts.sort((left, right) =>
    left.severity === right.severity
      ? left.service.localeCompare(right.service)
      : left.severity === 'page'
        ? -1
        : 1,
  );
}

export function backupPlan(options: {
  targets: readonly BackupTarget[];
  intervalHours: number;
  retentionDays: number;
  restoreTestEveryDays: number;
}): BackupEntry[] {
  const { targets, intervalHours, retentionDays, restoreTestEveryDays } = options;
  if (!targets.length) throw new Error('A backup plan needs at least one target.');
  if (!(intervalHours > 0)) throw new Error('The backup interval must be above zero hours.');
  if (!Number.isInteger(retentionDays) || retentionDays < 1)
    throw new Error('Retention must be a whole number of days, at least one.');
  if (!Number.isInteger(restoreTestEveryDays) || restoreTestEveryDays < 1)
    throw new Error('A restore test needs a whole number of days, at least one.');
  if (restoreTestEveryDays > retentionDays)
    throw new Error('A restore test cannot be less frequent than retention.');
  const copiesKept = Math.floor((retentionDays * 24) / intervalHours);
  if (copiesKept < 2)
    throw new Error(
      `A target with fewer than two copies is not a backup: ${targets[0].name}. Widen retention or shorten the interval.`,
    );
  return targets.map((target) => {
    if (!target.source.trim())
      throw new Error(`A backup target needs where its copies live: ${target.name}.`);
    return {
      target: target.name,
      everyHours: intervalHours,
      copiesKept,
      restoreTestEveryDays,
    };
  });
}

export function allocateCost(options: {
  totalUsd: number;
  shares: readonly Share[];
}): Allocation[] {
  const { totalUsd, shares } = options;
  if (!(totalUsd > 0)) throw new Error('A total above zero is required.');
  if (!shares.length) throw new Error('At least one share is required.');
  for (const share of shares) {
    if (!share.owner.trim()) throw new Error('Every share needs an owner.');
    if (share.share < 0) throw new Error(`A share cannot be negative: ${share.owner}.`);
  }
  const sum = shares.reduce((total, share) => total + share.share, 0);
  if (Math.abs(sum - 1) > 0.0001)
    throw new Error(`The shares must add up to 1, and they add up to ${sum}.`);
  const cents = Math.round(totalUsd * 100);
  const exact = shares.map((share) => cents * share.share);
  const floors = exact.map((value) => Math.floor(value));
  let remainder = cents - floors.reduce((total, value) => total + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((left, right) => right.fraction - left.fraction);
  const result = [...floors];
  for (const entry of order) {
    if (remainder <= 0) break;
    result[entry.index] += 1;
    remainder -= 1;
  }
  return shares.map((share, index) => ({ owner: share.owner, usd: result[index] / 100 }));
}

export function forecast(options: {
  history: readonly number[];
  horizonDays: number;
  source: string;
}): Forecast {
  const { history, horizonDays, source } = options;
  if (history.length < 3)
    throw new Error('A forecast needs at least three points of history, or it is a guess.');
  if (history.some((value) => value < 0)) throw new Error('History cannot hold a negative number.');
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 365)
    throw new Error('The horizon must be a whole number of days from 1 to 365.');
  if (!source.trim()) throw new Error('A forecast needs the source its history came from.');
  const n = history.length;
  const meanX = (n - 1) / 2;
  const meanY = history.reduce((total, value) => total + value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  history.forEach((value, index) => {
    numerator += (index - meanX) * (value - meanY);
    denominator += (index - meanX) ** 2;
  });
  const slopePerDay = denominator === 0 ? 0 : numerator / denominator;
  const intercept = meanY - slopePerDay * meanX;
  return {
    history: [...history],
    slopePerDay: Math.round(slopePerDay * 1000) / 1000,
    next: Math.round((intercept + slopePerDay * (n - 1 + horizonDays)) * 1000) / 1000,
    estimated: true,
    source,
    note: 'Straight line from history; not a promise.',
  };
}

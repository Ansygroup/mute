export type DoctorState = 'ok' | 'fail' | 'skip' | 'info';

export interface DoctorCheck {
  id: string;
  title: string;
  state: DoctorState;
  detail: string;
  /** The exact thing to run or change when this check fails. */
  next?: string;
}

export interface DoctorFacts {
  node: string;
  /** The lowest Node this build runs on, from package.json engines. */
  nodeRequired: string;
  platform: string;
  version: string;
  dataRoot: string;
  dataRootState: 'ok' | 'missing' | 'not-a-directory' | 'not-writable' | 'symlink';
  database:
    | { state: 'unset' }
    | { state: 'unreachable'; reason: string }
    | { state: 'reachable'; migrated: boolean };
  model: { connections: number } | { state: 'unknown' };
  channels: Array<{ channel: string; connected: boolean; error?: string }> | { state: 'unknown' };
  disk: { freeGb: number } | { state: 'unknown' };
  port: { port: number; free: boolean };
  build: { present: boolean };
}

const versionParts = (value: string) =>
  value
    .split('.')
    .map((part) => Math.trunc(Number(part)))
    .filter((part) => Number.isFinite(part));

export function nodeSatisfies(node: string, required: string): boolean {
  const [haveMajor = 0, haveMinor = 0] = versionParts(node);
  const [needMajor = 0, needMinor = 0] = versionParts(required.replace(/[^\d.]/g, ''));
  if (haveMajor !== needMajor) return haveMajor > needMajor;
  return haveMinor >= needMinor;
}

/** Checks that stop the report: nothing after them can be trusted or is worth running. */
const blocking = new Set(['node', 'data', 'database']);

export function doctorReport(facts: DoctorFacts): { checks: DoctorCheck[]; ok: boolean } {
  const checks: DoctorCheck[] = [];
  const stop = () => checks.some((check) => check.state === 'fail' && blocking.has(check.id));

  checks.push(
    nodeSatisfies(facts.node, facts.nodeRequired)
      ? { id: 'node', title: 'Node version', state: 'ok', detail: facts.node }
      : {
          id: 'node',
          title: 'Node version',
          state: 'fail',
          detail: `${facts.node}, this build needs ${facts.nodeRequired} or newer`,
          next: `Install Node ${facts.nodeRequired} or newer, then run: mute doctor`,
        },
  );

  if (!stop()) {
    const dataNext: Record<string, string> = {
      missing: `Create it, then run: mute doctor`,
      'not-a-directory': `Point MUTE_DATA_ROOT at a directory`,
      'not-writable': `Give this user write access to ${facts.dataRoot}`,
      symlink: `Point MUTE_DATA_ROOT at a real directory, not a link`,
    };
    checks.push(
      facts.dataRootState === 'ok'
        ? { id: 'data', title: 'Data folder', state: 'ok', detail: facts.dataRoot }
        : {
            id: 'data',
            title: 'Data folder',
            state: 'fail',
            detail: `${facts.dataRoot}: ${facts.dataRootState.replaceAll('-', ' ')}`,
            next: dataNext[facts.dataRootState] ?? 'Fix the data folder, then run: mute doctor',
          },
    );
  }

  if (!stop()) {
    const database = facts.database;
    if (database.state === 'unset')
      checks.push({
        id: 'database',
        title: 'Database',
        state: 'fail',
        detail: 'DATABASE_URL is not set',
        next: 'Run: docker compose up -d postgres',
      });
    else if (database.state === 'unreachable')
      checks.push({
        id: 'database',
        title: 'Database',
        state: 'fail',
        detail: `cannot reach it: ${database.reason}`,
        next: 'Run: docker compose up -d postgres',
      });
    else if (!database.migrated)
      checks.push({
        id: 'database',
        title: 'Database',
        state: 'fail',
        detail: 'reachable, but the tables this build needs are missing',
        next: 'Start the app once so it applies its migrations, then run: mute doctor',
      });
    else checks.push({ id: 'database', title: 'Database', state: 'ok', detail: 'reachable' });
  }

  if (!stop()) {
    if ('state' in facts.model)
      checks.push({
        id: 'model',
        title: 'Model provider',
        state: 'skip',
        detail: 'not checked from here',
      });
    else if (facts.model.connections === 0)
      checks.push({
        id: 'model',
        title: 'Model provider',
        state: 'fail',
        detail: 'no model connection is configured',
        next: 'Add one in Settings, then run: mute doctor',
      });
    else
      checks.push({
        id: 'model',
        title: 'Model provider',
        state: 'ok',
        detail: `${facts.model.connections} connection${facts.model.connections === 1 ? '' : 's'}`,
      });

    if ('state' in facts.channels)
      checks.push({ id: 'channels', title: 'Chat apps', state: 'skip', detail: 'not checked' });
    else {
      const broken = facts.channels.filter((channel) => channel.error);
      checks.push({
        id: 'channels',
        title: 'Chat apps',
        state: 'info',
        detail: facts.channels.length
          ? facts.channels
              .map(
                (channel) =>
                  `${channel.channel}: ${channel.error ? `error ${channel.error}` : channel.connected ? 'connected' : 'not connected'}`,
              )
              .join(', ')
          : 'none configured',
        ...(broken.length ? { next: 'Reconnect the app named above in Settings' } : {}),
      });
    }

    if ('state' in facts.disk)
      checks.push({ id: 'disk', title: 'Free space', state: 'skip', detail: 'not checked' });
    else
      checks.push(
        facts.disk.freeGb >= 1
          ? {
              id: 'disk',
              title: 'Free space',
              state: 'ok',
              detail: `${facts.disk.freeGb} GB free`,
            }
          : {
              id: 'disk',
              title: 'Free space',
              state: 'fail',
              detail: `${facts.disk.freeGb} GB free, this needs at least 1 GB`,
              next: `Free space on the volume holding ${facts.dataRoot}`,
            },
      );

    checks.push(
      facts.port.free
        ? { id: 'port', title: 'Port', state: 'ok', detail: `${facts.port.port} is free` }
        : {
            id: 'port',
            title: 'Port',
            state: 'fail',
            detail: `${facts.port.port} is already in use`,
            next: `Stop what holds ${facts.port.port}, or run with another port`,
          },
    );

    checks.push(
      facts.build.present
        ? { id: 'build', title: 'Interface build', state: 'ok', detail: 'present' }
        : {
            id: 'build',
            title: 'Interface build',
            state: 'fail',
            detail: 'the interface has not been built',
            next: 'Run: pnpm run build',
          },
    );
  }

  return { checks, ok: checks.every((check) => check.state !== 'fail') };
}

/**
 * One line to paste when reporting a problem: what this is, where, and the first thing that
 * failed. Never carries a secret; the caller passes no connection string into it.
 */
export function doctorSummary(facts: DoctorFacts, checks: DoctorCheck[]): string {
  const first = checks.find((check) => check.state === 'fail');
  const head = `mute ${facts.version} · ${facts.platform} · node ${facts.node}`;
  return first
    ? `${head} · first failure: ${first.title} — ${first.detail}`
    : `${head} · all checks passed`;
}

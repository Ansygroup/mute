/*
 * API-anything as Mute's optional read layer.
 *
 * API Anything (goodnight000/api-anything, MIT, npm `api-anything`) turns a site's own traffic into
 * a read an agent can call as JSON. The owner's measured reason for wanting it: reading a page costs
 * 380 ms against 3.13 s through the browser, and less of it reaches the model's context.
 *
 * The rules here are the owner's, and they are enforced in one place so no caller can drift from
 * them: the process is always started read-only (`--no-learn` on `serve` and `mcp`, never
 * `--allow-writes`), setup never shares anything (`--no-share`) and never signs in or imports
 * cookies, and the version is pinned. A drift is incomplete work, not a failed attempt: the answer
 * is to re-learn the operation, never to retry the call that drifted.
 *
 * The catalog is written by other people, so a site's spec is reviewed before it is used, and a
 * number that matters (a price, an amount) is confirmed from a second source: a field whose meaning
 * changed while its type did not cannot be detected here.
 */

/** The one version this build may run. A different version is a different set of rules. */
export const apiAnythingVersion = '0.8.0';

export type ApiAnythingMode = 'serve' | 'mcp' | 'call' | 'setup';

/**
 * Flags and subcommands that would turn a read into a write, a sign-in, or a share.
 * They are refused by name rather than filtered out, so a caller that asks for one hears about it.
 */
const refused = [
  '--allow-writes',
  'login',
  'logout',
  'import',
  'import-cookies',
  '--cookies',
  '--share',
  '--learn',
] as const;

/** The argv for one run of the pinned CLI, with the owner's read-only rules already applied. */
export function apiAnythingArgs(
  mode: ApiAnythingMode,
  args: readonly string[] = [],
  version = apiAnythingVersion,
): string[] {
  for (const argument of args) {
    const flag = argument.toLowerCase();
    if (refused.some((name) => flag === name || flag.startsWith(`${name}=`)))
      throw new Error(`api-anything is read-only here: ${argument} is refused.`);
  }
  const pinned = `api-anything@${version}`;
  switch (mode) {
    case 'serve':
      return ['-y', pinned, 'serve', '--no-learn', ...args];
    case 'mcp':
      return ['-y', pinned, 'mcp', '--no-learn', ...args];
    case 'setup':
      return ['-y', pinned, 'setup', '--no-share', ...args];
    case 'call':
      return ['-y', pinned, 'call', ...args];
  }
}

/** What a call's own answer says happened. Only the fields this build reads are named. */
export interface ApiAnythingAnswer {
  ok?: boolean;
  class?: string;
  reason?: string;
}

export type DriftPlan =
  { kind: 'relearn'; reason: string } | { kind: 'answer' } | { kind: 'failed'; reason: string };

/**
 * What to do with one answer.
 *
 * A drift means the site changed under the learned operation. Retrying the same call would fail the
 * same way and spend another request, so the only next step is to re-learn it. Everything else that
 * failed is reported as it is, and an answer is an answer.
 */
export function planAfterCall(answer: ApiAnythingAnswer): DriftPlan {
  const reason = (answer.reason ?? '').trim();
  if (answer.ok !== false && answer.class !== 'drift') return { kind: 'answer' };
  const drifted = answer.class === 'drift' || /drift|schema|changed|no longer/i.test(reason);
  if (drifted)
    return {
      kind: 'relearn',
      reason: reason || 'the site changed under the learned operation',
    };
  return { kind: 'failed', reason: reason || 'the call failed' };
}

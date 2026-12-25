#!/usr/bin/env node
// Makes a red nightly outlive the run that found it.
//
// The end-to-end jobs run on main at 02:17 UTC, which is 04:17 where the owner lives, and the
// person who would read a red at that hour does not exist: task agents are created per job and
// expire. A run summary is read by nobody who was not already looking. An open issue survives the
// agent that would have read it, sits in the repository, and is the thing the next person finds.
//
// One issue per job, matched on the title, so five reds are five issues rather than one blur, and a
// second red night comments on the open issue instead of opening a duplicate. The next green
// nightly comments and closes it, because an issue nobody closes is the same as no issue after a
// week.
//
// Usage:
//   GITHUB_TOKEN=... GITHUB_REPOSITORY=owner/name node --experimental-transform-types \
//     scripts/nightly-red.ts --workflow first-run --job first-run-chat --status failure \
//     --sha <sha> --run-url <url>
// Options: --label <name> (default nightly-red), --dry-run
// Prints one JSON object: the decision, the issue number when there is one, and what was sent.

const api = 'https://api.github.com';

export const defaultLabel = 'nightly-red';

export interface Action {
  workflow: string;
  job: string;
  status: string;
  sha: string;
  runUrl: string;
  label: string;
  dryRun: boolean;
  now: string;
}

export type Decision = 'nothing' | 'create' | 'comment' | 'close';

/** One issue per job, so a reader knows which job is red from the title alone. */
export function issueTitle(workflow: string, job: string): string {
  return `nightly-red: ${workflow} / ${job}`;
}

/**
 * A green nightly only acts when there is an issue to close, and a red one always acts. Anything
 * that is neither success nor failure (a cancelled run, a skipped job) does nothing: a cancelled
 * run says nothing about main.
 */
export function decide(status: string, openIssue: number | null): Decision {
  if (status !== 'success' && status !== 'failure') return 'nothing';
  if (status === 'success') return openIssue === null ? 'nothing' : 'close';
  return openIssue === null ? 'create' : 'comment';
}

export function failureBody(action: Action): string {
  return [
    '**main is broken by something the pull request runs did not see.**',
    '',
    `- Workflow: \`${action.workflow}\``,
    `- Job: \`${action.job}\``,
    `- Commit: \`${action.sha}\``,
    `- Run: ${action.runUrl}`,
    `- Seen: ${action.now}`,
    '',
    'Every pull request runs this job before it merges, so a red here means two changes that each',
    'passed alone do not pass together. The last merge before this run is the first suspect, and',
    '`git log` on main names the rest.',
    '',
    'Who to tell: the merge agent, at the start of its next shift, before it merges anything else.',
    'Hold main until this is green.',
    '',
    'This issue closes itself when the nightly passes. Nobody is woken for it.',
  ].join('\n');
}

export function recoveryBody(action: Action): string {
  return [
    `Green again at \`${action.sha}\`: ${action.runUrl}`,
    '',
    'The nightly end-to-end check on main passed, so what this issue was opened for is not failing',
    'now. Closing it here rather than by hand, because an issue nobody closes is the same as no',
    'issue after a week.',
  ].join('\n');
}

export function parseArgs(argv: string[]): Action {
  const value = (name: string): string | undefined => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? undefined : argv[at + 1];
  };
  const required = (name: string): string => {
    const found = value(name);
    if (!found) throw new Error(`--${name} is required`);
    return found;
  };
  return {
    workflow: required('workflow'),
    job: required('job'),
    status: required('status'),
    sha: required('sha'),
    runUrl: required('run-url'),
    label: value('label') ?? defaultLabel,
    dryRun: argv.includes('--dry-run'),
    now: value('now') ?? new Date().toISOString(),
  };
}

interface Issue {
  number: number;
  title: string;
}

async function call(
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function main(argv: string[]): Promise<number> {
  let action: Action;
  try {
    action = parseArgs(argv);
  } catch (error) {
    console.error(String(error));
    return 2;
  }
  const token = process.env.GITHUB_TOKEN ?? '';
  const repository = process.env.GITHUB_REPOSITORY ?? '';
  if (!action.dryRun && (!token || !repository)) {
    console.error('GITHUB_TOKEN and GITHUB_REPOSITORY are required unless --dry-run is given');
    return 2;
  }

  const title = issueTitle(action.workflow, action.job);
  let open: Issue | null = null;
  if (!action.dryRun) {
    const listed = await call(token, 'GET', `/repos/${repository}/issues?state=open&per_page=100`);
    const issues = Array.isArray(listed.body) ? (listed.body as Issue[]) : [];
    open = issues.find((issue) => issue.title === title) ?? null;
  }

  const decision = decide(action.status, open === null ? null : open.number);
  const result: Record<string, unknown> = {
    decision,
    title,
    issue: open === null ? null : open.number,
    workflow: action.workflow,
    job: action.job,
    status: action.status,
    sha: action.sha,
  };
  if (action.dryRun || decision === 'nothing') {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }

  if (decision === 'create') {
    // The label is created once and ignored after that. A create with an unknown label is refused
    // on some paths, and an issue without the label is an issue nobody searches for.
    await call(token, 'POST', `/repos/${repository}/labels`, {
      name: action.label,
      color: 'b60205',
      description: 'A nightly end-to-end check on main failed and nobody was awake to read it.',
    });
    const created = await call(token, 'POST', `/repos/${repository}/issues`, {
      title,
      body: failureBody(action),
      labels: [action.label],
    });
    result.issue = (created.body as Issue | null)?.number ?? null;
  } else if (decision === 'comment') {
    await call(token, 'POST', `/repos/${repository}/issues/${open!.number}/comments`, {
      body: failureBody(action),
    });
  } else {
    await call(token, 'POST', `/repos/${repository}/issues/${open!.number}/comments`, {
      body: recoveryBody(action),
    });
    await call(token, 'PATCH', `/repos/${repository}/issues/${open!.number}`, {
      state: 'closed',
      state_reason: 'completed',
    });
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith('nightly-red.ts')) {
  process.exit(await main(process.argv.slice(2)));
}

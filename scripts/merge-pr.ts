#!/usr/bin/env node
// Merges a pull request and refuses to give the merge commit a subject that is not the PR title.
//
// Two merges in one night landed on main with a subject of `Head: <sha>` - #838 as
// `Head: Head: 7ec820f4…` and #843 as `Head: 7f2c637e…` - because the caller passed the head sha
// Where the title goes. The commit is on main and main is not rewritten, so the subject was lost.
// This composes the subject from the pull request's own `title` field and nothing else, refuses a
// Title that looks like a sha or starts with `Head:`, and reads the subject back off the merge
// Commit after the merge so a wrong subject fails loudly here instead of sitting on main.
//
// Usage: node --experimental-transform-types scripts/merge-pr.ts --pr 842 [--sha <full sha>]
// [--method squash] [--token-file <path>] [--repo owner/name]

/** A pull request's title is the only thing that may become the merge subject. */
export class MergeSubjectError extends Error {}

const SHA = /^[0-9a-f]{7,40}$/i;

/**
 * The merge subject for a pull request, or a refusal.
 *
 * Refuses a title that is empty, that is a bare sha, or that begins with `Head:` - the two shapes
 * That reached main - so the guard names the defect rather than passing it through.
 */
export function mergeSubject(pr: { title?: string | null }): string {
  const title = (pr.title ?? '').trim();
  if (title === '')
    throw new MergeSubjectError('the pull request has no title to use as a subject');
  if (/^head:/i.test(title))
    throw new MergeSubjectError(`the title is a head marker, not a subject: ${title}`);
  if (SHA.test(title))
    throw new MergeSubjectError(`the title is a bare sha, not a subject: ${title}`);
  return title;
}

/** Refuses when the sha asked for is not the pull request's head, so a stale sha cannot merge. */
export function assertHead(requested: string | undefined, head: string): string {
  if (!requested) return head;
  if (requested.trim() !== head)
    throw new MergeSubjectError(`asked to merge ${requested} but the head is ${head}`);
  return head;
}

/** Refuses when the merge commit's subject is not the title the merge was asked to use. */
export function assertLandedSubject(subject: string, expected: string): string {
  const landed = subject.trim();
  if (landed !== expected)
    throw new MergeSubjectError(`the merge commit subject is "${landed}", not "${expected}"`);
  return landed;
}

interface Args {
  pr: number;
  sha?: string;
  method: string;
  repo: string;
  tokenFile?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { pr: 0, method: 'squash', repo: 'Ansygroup/mute' };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag === '--pr') args.pr = Number(argv[++index]);
    else if (flag === '--sha') args.sha = argv[++index];
    else if (flag === '--method') args.method = argv[++index] ?? 'squash';
    else if (flag === '--repo') args.repo = argv[++index] ?? args.repo;
    else if (flag === '--token-file') args.tokenFile = argv[++index];
  }
  return args;
}

async function call(path: string, token: string, init?: RequestInit) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json()) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, body };
}

/** Merges the pull request, or throws before touching it. Returns what landed, read back. */
export async function mergePullRequest(args: Args, token: string) {
  const pr = await call(`/repos/${args.repo}/pulls/${args.pr}`, token);
  if (!pr.ok) throw new MergeSubjectError(`could not read #${args.pr}: ${pr.status}`);
  const title = mergeSubject({ title: pr.body['title'] as string | null });
  const headField = pr.body['head'] as { sha?: string } | undefined;
  const head = assertHead(args.sha, headField?.sha ?? '');
  const merged = await call(`/repos/${args.repo}/pulls/${args.pr}/merge`, token, {
    method: 'PUT',
    body: JSON.stringify({
      commit_title: title,
      commit_message: `Merge pull request #${args.pr} from ${args.repo}`,
      sha: head,
      merge_method: args.method,
    }),
  });
  if (!merged.ok)
    throw new MergeSubjectError(
      `merge of #${args.pr} failed: ${merged.status} ${JSON.stringify(merged.body)}`,
    );
  const sha = merged.body['sha'] as string;
  const commit = await call(`/repos/${args.repo}/commits/${sha}`, token);
  const landed = assertLandedSubject(
    ((commit.body['commit'] as { message: string }).message ?? '').split('\n')[0]!,
    title,
  );
  return { pr: args.pr, title, sha, landed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pr || !args.tokenFile) {
    console.error('merge-pr: --pr and --token-file are required');
    process.exit(2);
  }
  const { readFileSync } = await import('node:fs');
  const token = readFileSync(args.tokenFile, 'utf8').trim();
  try {
    const result = await mergePullRequest(args, token);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`merge-pr: ${(error as Error).message}`);
    process.exit(1);
  }
}

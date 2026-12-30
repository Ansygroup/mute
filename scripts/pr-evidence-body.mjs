#!/usr/bin/env node
// Writes the Verification and Adversarial lines on a Dependabot pull request, from that pull
// request's own runs.
//
// Dependabot rebuilds a pull request's body from its template every time it force-pushes the
// branch, so a line written there by hand is a draft with an expiry: #1620 and #1622 lost every
// hand-written line at 15:22 on 28 December, and #1618 - a branch the bot does not own - kept its
// body through its merge. What survives a rebase is a line a run writes, because the run runs
// again after it.
//
// Two rules shape the code below. A line that names a sha is a claim about that sha, so nothing is
// written for a sha that is no longer the pull request's head, and the gate refuses a block that
// names an older one. And a rewrite has to converge: the block between the markers is replaced,
// never appended to, so ten rebases leave one block carrying the head they ended on.
//
// Usage, from .github/workflows/pr-evidence-write.yml:
//   GH_TOKEN=... GITHUB_REPOSITORY=owner/repo PR=1653 HEAD_SHA=... node scripts/pr-evidence-body.mjs

const API = 'https://api.github.com';

export const BEGIN = '<!-- pr-evidence: begin -->';
export const END = '<!-- pr-evidence: end -->';

// The checks a ruleset requires on main, by job name. The body cites these because a merge waits
// for them; the rest of the run list is reported by the pull request itself.
export const REQUIRED_CHECKS = ['check', 'docs', 'format'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The newest run of each required check, or `missing` for one that never reported. */
export function requiredConclusions(checkRuns) {
  const newest = new Map();
  for (const run of checkRuns) {
    if (!REQUIRED_CHECKS.includes(run.name)) continue;
    const seen = newest.get(run.name);
    if (!seen || String(run.started_at ?? '') > String(seen.started_at ?? ''))
      newest.set(run.name, run);
  }
  return REQUIRED_CHECKS.map((name) => {
    const run = newest.get(name);
    return { name, status: run?.status ?? 'missing', conclusion: run?.conclusion ?? null };
  });
}

/** Every dependency a manifest declares, by name, whichever block it is declared in. */
function declared(manifest) {
  const found = new Map();
  for (const block of [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ]) {
    for (const [name, version] of Object.entries(manifest[block] ?? {})) found.set(name, version);
  }
  return found;
}

/** What moved between two versions of a manifest: the versions that changed, and any name that came or went. */
export function manifestMove(baseText, headText) {
  const before = declared(JSON.parse(baseText));
  const after = declared(JSON.parse(headText));
  const moved = [];
  const added = [];
  const removed = [];
  for (const [name, version] of after) {
    if (!before.has(name)) added.push(name);
    else if (before.get(name) !== version)
      moved.push({ name, from: before.get(name), to: version });
  }
  for (const name of before.keys()) if (!after.has(name)) removed.push(name);
  return { moved, added, removed };
}

function phrase(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/**
 * The two lines, quoting the command each one ran and what it printed.
 *
 * Both commands are the ones this script itself ran against the API a moment earlier, so a reader
 * can run either by hand and get the same answer while the head is the same.
 */
export function composeEvidence(input) {
  const { repo, pr, headSha, baseSha, conclusions, files, moves } = input;
  const short = headSha.slice(0, 9);
  const printed = conclusions.map(
    (entry) => `\`${entry.name} ${entry.conclusion ?? entry.status}\``,
  );
  const checksCommand = `gh api repos/${repo}/commits/${headSha}/check-runs --jq '.check_runs[] | .name + " " + (.conclusion // .status)' | grep -E '^(check|docs|format) ' | sort`;
  const verification = `Verification: \`${checksCommand}\` printed ${phrase(printed)} on ${short}.`;

  const facts = [];
  if (moves.moved.length) {
    facts.push(
      `${phrase(moves.moved.map((entry) => `\`${entry.name}\` ${entry.from} -> ${entry.to}`))} moved forward`,
    );
  }
  if (moves.added.length)
    facts.push(`${phrase(moves.added.map((name) => `\`${name}\``))} was added`);
  if (moves.removed.length)
    facts.push(`${phrase(moves.removed.map((name) => `\`${name}\``))} was removed`);
  if (!facts.length) {
    facts.push(
      files.some((file) => file.endsWith('package.json'))
        ? 'no declared dependency changed'
        : 'no manifest changed, so no dependency moved',
    );
  }
  const filesCommand = `gh api repos/${repo}/pulls/${pr}/files --jq '.[].filename'`;
  const adversarial = `Adversarial: a bump can carry a second change or a version that went backwards, so \`${filesCommand}\` printed ${phrase(files.map((file) => `\`${file}\``))}, and comparing the manifests at ${baseSha.slice(0, 9)} and ${short} shows ${facts.join(', ')}.`;
  return { verification, adversarial };
}

/** The two lines as the block the body carries, between markers this script can find again. */
export function block(evidence) {
  return [BEGIN, evidence.verification, evidence.adversarial, END].join('\n');
}

/**
 * The body with its block replaced, or the block added when there is none.
 *
 * Replacing in place is what keeps a rebase from piling up: the same head composes the same block,
 * so a second run on an unchanged head returns the body it was given.
 */
export function replaceBlock(body, next) {
  const start = body.indexOf(BEGIN);
  if (start === -1) {
    const kept = body.trimEnd();
    return kept ? `${kept}\n\n${next}\n` : `${next}\n`;
  }
  const end = body.indexOf(END, start + BEGIN.length);
  const tail = end === -1 ? '' : body.slice(end + END.length);
  return `${body.slice(0, start)}${next}${tail}`;
}

async function request(token, path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(
      `${init.method ?? 'GET'} ${path} answered ${response.status}: ${(await response.text()).slice(0, 300)}`,
    );
  }
  return response.status === 204 ? null : response.json();
}

/** The three conclusions, once all three have reported, or null when they never do. */
async function waitForChecks(token, repo, sha, budgetMs) {
  const startedAt = Date.now();
  let seen = '';
  for (;;) {
    const answer = await request(token, `/repos/${repo}/commits/${sha}/check-runs?per_page=100`);
    const conclusions = requiredConclusions(answer.check_runs ?? []);
    const line = conclusions
      .map((entry) => `${entry.name} ${entry.conclusion ?? entry.status}`)
      .join(', ');
    if (line !== seen) {
      console.log(`pr-evidence-write: ${line}`);
      seen = line;
    }
    if (conclusions.every((entry) => entry.status === 'completed')) return conclusions;
    if (
      conclusions.every((entry) => entry.status === 'missing') &&
      Date.now() - startedAt > 10 * 60 * 1000
    ) {
      console.error(
        `pr-evidence-write: no run of the required checks reached ${sha.slice(0, 9)} in ten minutes.`,
      );
      return null;
    }
    if (Date.now() - startedAt >= budgetMs) return null;
    await sleep(20000);
  }
}

async function changedFiles(token, repo, pr) {
  const files = [];
  for (let page = 1; ; page += 1) {
    const batch = await request(
      token,
      `/repos/${repo}/pulls/${pr}/files?per_page=100&page=${page}`,
    );
    files.push(...batch.map((file) => file.filename));
    if (batch.length < 100) return files;
  }
}

async function readManifest(token, repo, path, ref) {
  const answer = await request(token, `/repos/${repo}/contents/${path}?ref=${ref}`);
  if (!answer?.content) return null;
  return Buffer.from(answer.content, 'base64').toString('utf8');
}

async function movesFor(token, repo, baseSha, headSha, files) {
  const moves = { moved: [], added: [], removed: [] };
  for (const path of files.filter((file) => file.endsWith('package.json'))) {
    const [before, after] = await Promise.all([
      readManifest(token, repo, path, baseSha),
      readManifest(token, repo, path, headSha),
    ]);
    if (!before || !after) continue;
    const change = manifestMove(before, after);
    moves.moved.push(...change.moved);
    moves.added.push(...change.added);
    moves.removed.push(...change.removed);
  }
  return moves;
}

/**
 * Ask the gate to read the body again.
 *
 * Writing the body with this token fires no `edited` event - GitHub does not start a workflow from
 * a change its own token made - so the gates run from the push has already refused a body that was
 * empty then. That run reads the body from the pull request rather than from its own event payload,
 * which is what makes a re-run of it see the lines just written.
 */
async function rerunGate(token, repo, sha) {
  const deadline = Date.now() + 120000;
  for (;;) {
    const answer = await request(token, `/repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`);
    const gate = (answer.workflow_runs ?? []).find((run) => run.name === 'gates');
    if (!gate) {
      console.log('pr-evidence-write: no gates run for this head, so there is nothing to re-run.');
      return;
    }
    if (gate.status === 'completed') {
      if (gate.conclusion === 'success') {
        console.log('pr-evidence-write: gates already passed on this head.');
        return;
      }
      await request(token, `/repos/${repo}/actions/runs/${gate.id}/rerun-failed-jobs`, {
        method: 'POST',
      });
      console.log(
        `pr-evidence-write: re-ran gates on ${sha.slice(0, 9)}, which reads the body from the pull request.`,
      );
      return;
    }
    if (Date.now() >= deadline) {
      console.log(
        `pr-evidence-write: gates was still ${gate.status} after two minutes; re-run it once it finishes.`,
      );
      return;
    }
    await sleep(10000);
  }
}

async function main() {
  const repo = (process.env.GITHUB_REPOSITORY ?? '').trim();
  const pr = Number(process.env.PR ?? '');
  const named = (process.env.HEAD_SHA ?? '').trim();
  const token = (process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? '').trim();
  if (!repo || !pr || !named || !token) {
    console.error('pr-evidence-write: GITHUB_REPOSITORY, PR, HEAD_SHA and GH_TOKEN are required.');
    return 1;
  }
  const pull = await request(token, `/repos/${repo}/pulls/${pr}`);
  if (pull.user?.login !== 'dependabot[bot]') {
    console.log(
      `pr-evidence-write: #${pr} is not a Dependabot pull request, so its body is its author's.`,
    );
    return 0;
  }
  if (pull.head.sha !== named) {
    console.log(
      `pr-evidence-write: #${pr} is at ${pull.head.sha.slice(0, 9)}, not ${named.slice(0, 9)}; a run for a sha that has moved on writes nothing.`,
    );
    return 0;
  }
  const conclusions = await waitForChecks(token, repo, named, 40 * 60 * 1000);
  if (!conclusions) {
    console.error(
      'pr-evidence-write: the required checks did not conclude in time, so no line was written.',
    );
    return 1;
  }
  const files = await changedFiles(token, repo, pr);
  const moves = await movesFor(token, repo, pull.base.sha, named, files);
  const evidence = composeEvidence({
    repo,
    pr,
    headSha: named,
    baseSha: pull.base.sha,
    conclusions,
    files,
    moves,
  });
  const body = pull.body ?? '';
  const next = replaceBlock(body, block(evidence));
  if (next === body) {
    console.log('pr-evidence-write: the body already carries this block.');
  } else {
    await request(token, `/repos/${repo}/pulls/${pr}`, {
      method: 'PATCH',
      body: JSON.stringify({ body: next }),
    });
    console.log(`pr-evidence-write: wrote the two lines for ${named.slice(0, 9)} on #${pr}.`);
  }
  await rerunGate(token, repo, named);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main());

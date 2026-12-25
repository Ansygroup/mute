#!/usr/bin/env node
/**
 * A job cancelled at its own ceiling is a timeout, and a timeout is red.
 *
 * `judge` in check.yml treats a `cancelled` job as a notice, and it is right to: a newer push
 * cancels the run it supersedes, and failing on that made every rebased branch red for a shard that
 * never ran (run 48467257500 on #291). But GitHub reports a job that runs out its `timeout-minutes`
 * with the same conclusion, so every ceiling in this repository is also a gate that opens silently
 * when it runs out of time. #1478 is the case that made it visible: `check-desktop` ran 25m15s
 * against a 25-minute ceiling, ended `cancelled`, and `check` went green seven seconds later.
 *
 * The two facts are distinguishable by one number: how long the job ran against how long it was
 * allowed. A `cancelled` job that ran to within a minute of its ceiling is a timeout; one cancelled
 * well before it is a superseded push. Neither number is in the job context, so both are read here:
 * durations from the run's own jobs endpoint, ceilings from this workflow file at the commit the run
 * is testing.
 *
 * The property that matters: there is no per-job list. A job added next month inherits the rule the
 * day it exists, because it is computed from the workflow file that declares it. If this ever needs
 * a line per job, the rule has stopped being a rule.
 *
 *   node scripts/judge-cancelled-timeouts.mjs                       # the run this job is part of
 *   node scripts/judge-cancelled-timeouts.mjs --jobs j.json --workflow w.yml   # fixtures
 *   node scripts/judge-cancelled-timeouts.mjs --grace 0             # a stricter minute
 */
import { readFileSync } from 'node:fs';

/* A timeout cancel lands a few seconds after the limit, not on it: 25m15s against a 25-minute
 * ceiling. A superseded push is cancelled minutes early, not seconds, so a minute of grace separates
 * the two without needing a per-job number. */
const DEFAULT_GRACE_SECONDS = 60;

const argOf = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
};

/** The jobs a workflow file declares, with the ceiling each one sets. Keyed by the name GitHub
 * reports, because that is what the jobs endpoint returns: `name:` when the job sets one, the job
 * key otherwise, and a matrix job keeps the literal prefix before its first `${{`. */
export function ceilingsFrom(workflow) {
  const ceilings = new Map();
  const lines = workflow.split('\n');
  let inJobs = false;
  let current = null;
  let name = null;
  for (const line of lines) {
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;
    if (/^\S/.test(line) && !/^jobs:/.test(line)) break;
    const key = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (key) {
      if (current && name !== null) ceilings.set(name, current);
      current = null;
      name = key[1];
      continue;
    }
    if (name === null) continue;
    const timeout = /^\s{4}timeout-minutes:\s*(\d+)\s*$/.exec(line);
    if (timeout) current = Number(timeout[1]);
    const jobName = /^\s{4}name:\s*(.+?)\s*$/.exec(line);
    if (jobName) name = jobName[1].replace(/^["']|["']$/g, '');
  }
  if (current && name !== null) ceilings.set(name, current);
  return ceilings;
}

/** The ceiling that governs one job, by exact name or by the static prefix of a matrix name. */
export function ceilingFor(jobName, ceilings) {
  if (ceilings.has(jobName)) return ceilings.get(jobName);
  for (const [name, ceiling] of ceilings) {
    const staticPart = name.split('${{')[0].trimEnd();
    if (staticPart && staticPart !== name && jobName.startsWith(staticPart)) return ceiling;
  }
  return null;
}

/** How long a job ran, in seconds, or null when GitHub never started it. */
export function ranSeconds(job) {
  if (!job.started_at || !job.completed_at) return null;
  const started = Date.parse(job.started_at);
  const completed = Date.parse(job.completed_at);
  if (Number.isNaN(started) || Number.isNaN(completed)) return null;
  return Math.round((completed - started) / 1000);
}

/** The jobs that ran out their ceiling: cancelled, with a duration at or past the limit. */
export function timeoutsFrom(jobs, ceilings, graceSeconds = DEFAULT_GRACE_SECONDS) {
  const timeouts = [];
  for (const job of jobs) {
    if (job.conclusion !== 'cancelled') continue;
    const ceiling = ceilingFor(job.name, ceilings);
    if (ceiling === null) continue;
    const ran = ranSeconds(job);
    if (ran === null) continue;
    if (ran < ceiling * 60 - graceSeconds) continue;
    timeouts.push({ name: job.name, ranSeconds: ran, ceilingMinutes: ceiling });
  }
  return timeouts;
}

async function github(path, token) {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub ${path} answered ${response.status}`);
  return response;
}

async function main() {
  const grace = Number(argOf('grace', DEFAULT_GRACE_SECONDS));
  const jobsFile = argOf('jobs', null);
  const workflowFile = argOf('workflow', null);

  let jobs;
  let workflow;
  if (jobsFile && workflowFile) {
    jobs = JSON.parse(readFileSync(jobsFile, 'utf8'));
    jobs = Array.isArray(jobs) ? jobs : (jobs.jobs ?? []);
    workflow = readFileSync(workflowFile, 'utf8');
  } else {
    const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
    const repo = process.env.GITHUB_REPOSITORY;
    const runId = process.env.GITHUB_RUN_ID;
    const attempt = process.env.GITHUB_RUN_ATTEMPT ?? '1';
    const sha = process.env.GITHUB_SHA;
    if (!token || !repo || !runId || !sha)
      throw new Error('GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID and GITHUB_SHA are required');
    const jobsResponse = await github(
      `/repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
      token,
    );
    jobs = (await jobsResponse.json()).jobs ?? [];
    const workflowResponse = await github(
      `/repos/${repo}/contents/.github/workflows/check.yml?ref=${sha}`,
      token,
    );
    const contents = await workflowResponse.json();
    workflow = Buffer.from(contents.content, 'base64').toString('utf8');
  }

  const ceilings = ceilingsFrom(workflow);
  const timeouts = timeoutsFrom(jobs, ceilings, grace);
  for (const timeout of timeouts) {
    const ran = `${Math.floor(timeout.ranSeconds / 60)}m${timeout.ranSeconds % 60}s`;
    const line = `the ${timeout.name} job ran ${ran} against a ${timeout.ceilingMinutes}-minute ceiling and was cancelled, which is a timeout`;
    console.error(line);
    if (process.env.GITHUB_ACTIONS === 'true') console.log(`::error::${line}`);
  }
  if (timeouts.length > 0) process.exit(1);
  const cancelled = jobs.filter((job) => job.conclusion === 'cancelled').length;
  console.log(
    `${jobs.length} jobs read, ${ceilings.size} ceilings in the workflow, ${cancelled} cancelled, none of them at its ceiling.`,
  );
}

if (process.argv[1] && process.argv[1].endsWith('judge-cancelled-timeouts.mjs')) await main();

#!/usr/bin/env node
// Whether a change can break the build at all.
//
// This is the rule `check.yml` used to express as a workflow-level `paths:` filter. It lives here
// because a filter at that level does not skip the heavy jobs, it removes the workflow - including
// the `check` job a ruleset has to require - and because a rule written in YAML cannot be tested.
//
// The rule, in full: a change confined to `docs/`, to a Markdown file, or to both is not code.
// The exception is the product's own Markdown: `src/**/*.md` and `skills/**/*.md` are content the
// runtime loads into a request when a skill is chosen, so they are code. The agent-facing skills
// under `.agents/skills/` are read by whoever is changing the repository, not by a product request,
// and stay on the docs side.
//
// Everything else is code. An empty change is not.
import { execFileSync } from 'node:child_process';

const productMarkdown = /^(src|skills)\/(?:.*\/)?[^/]*\.md$/;

export function isCode(paths) {
  for (const path of paths) {
    if (productMarkdown.test(path)) return true;
    if (path.startsWith('docs/') || path.endsWith('.md')) continue;
    return true;
  }
  return false;
}

/** The files this change touches, or null when there is no base commit to diff against. */
export function changedFiles(base) {
  if (!base) return null;
  try {
    execFileSync('git', ['cat-file', '-e', `${base}^{commit}`], { stdio: 'ignore' });
  } catch {
    return null;
  }
  return execFileSync('git', ['diff', '--name-only', base, 'HEAD'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const paths = changedFiles(process.argv[2]);
  // No base to compare with means the question cannot be answered, and an unanswerable question
  // runs everything rather than skipping it.
  const code = paths === null ? true : isCode(paths);
  if (paths) console.log(`changed files:\n${paths.join('\n')}`);
  console.log(`code=${code}`);
  if (process.env.GITHUB_OUTPUT) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(process.env.GITHUB_OUTPUT, `code=${code}\n`);
  }
}

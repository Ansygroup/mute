#!/usr/bin/env node
// Refuses a verification run whose tag is not the commit the run is checking.
//
// The workflow resolves a tag and then measures that release's artifact, while the harness comes
// from whatever ref the run was dispatched on. Nothing compared the two, so a dispatch from a
// branch about an older tag measured the old build with the branch's harness and the run page read
// as the branch. That is a gate reading a proxy - "we asked about tag Y" - for the fact - "we are
// measuring the code of Y".
//
// Two modes, because two different questions get asked of the same workflow and one rule cannot
// answer both.
//
// VERIFY is the default and the only mode whose pass means anything: the tag's commit must equal
// HEAD. A verification whose tag and harness are different commits is not a verification, whatever
// it prints.
//
// DIAGNOSE is for trying a harness against a shipped release. It may run at a ref whose commit
// differs, and it is exempt from the commit comparison - not from the verification: the artifact it
// fetched still has to pass every check below this step. What it may not do is report a result
// anyone reads as a verification of the release, so it says so in the first line of the step
// summary, and the job name carries DIAGNOSE so the run cannot be mistaken for the required check
// by name either.
//
// Usage, from the workflow after the tag is resolved:
//   TAG=mute-v0.10.30 MODE=verify node scripts/verify-tag-commit.mjs
// Exit 0 when the run may proceed, 1 when a verification's tag and harness are different commits,
// 2 when the tag, HEAD or the mode cannot be read - "I could not see" is never a pass.

import { execFileSync } from 'node:child_process';

const git = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

/** The commit a tag points at, annotated or not, from the remote so a shallow checkout is enough. */
function tagCommit(tag) {
  // An annotated tag has two refs: the tag object and the commit it wraps. The peeled ref wins,
  // because that is the commit a person means when they name the tag.
  const refs = git(['ls-remote', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`]);
  const lines = refs.split('\n').filter(Boolean);
  const peeled = lines.find((line) => line.endsWith(`refs/tags/${tag}^{}`));
  const direct = lines.find((line) => line.endsWith(`refs/tags/${tag}`));
  const chosen = peeled ?? direct;
  if (!chosen) return null;
  return chosen.split(/\s+/)[0];
}

const mode = (process.env.MODE ?? 'verify').trim().toLowerCase();
if (mode !== 'verify' && mode !== 'diagnose') {
  console.error(
    `verify-tag-commit: MODE is ${JSON.stringify(process.env.MODE ?? '')}, and the only modes are verify and diagnose; a run that cannot say which it is cannot say what its result means.`,
  );
  process.exit(2);
}

const tag = (process.env.TAG ?? '').trim();
if (!tag) {
  console.error('verify-tag-commit: TAG is not set, so there is nothing to verify.');
  process.exit(2);
}

let head;
try {
  head = git(['rev-parse', 'HEAD']);
} catch (error) {
  console.error(`verify-tag-commit: could not read HEAD: ${error.message}`);
  process.exit(2);
}

let commit;
try {
  commit = tagCommit(tag);
} catch (error) {
  console.error(`verify-tag-commit: could not read tag ${tag} from origin: ${error.message}`);
  process.exit(2);
}
if (!commit) {
  console.error(
    `verify-tag-commit: origin has no tag ${tag}, so this run cannot say what it is verifying.`,
  );
  process.exit(2);
}

const same = commit === head;

if (!same && mode === 'verify') {
  console.error(
    `::error::the tag ${tag} points at ${commit}, the workflow is running at ${head}; a verification must use the code of the release it verifies. Dispatch the diagnose mode if the point is to try a harness against a shipped release.`,
  );
  process.exit(1);
}

if (mode === 'diagnose') {
  // The caveat is the deliverable of this mode. It goes first in the summary so that anyone who
  // copies the result carries the sentence with it, and it is printed whether or not the commits
  // match - a diagnose run that happens to be at the right commit is still not a verification,
  // because it was not run as one.
  const sentence = same
    ? `this run measured ${tag} at ${commit} with a harness at ${commit}, the same commit, and it is still not a verification of that release: it was dispatched as a diagnostic.`
    : `this run measured ${tag} at ${commit} with a harness at ${head}; it is not a verification of that release.`;
  console.log(`verify-tag-commit: ${sentence}`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(summary, `**DIAGNOSE** - ${sentence}\n\n`);
  }
  process.exit(0);
}

console.log(`verify-tag-commit: ${tag} is ${commit}, which is the commit this run is checking.`);

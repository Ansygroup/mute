#!/usr/bin/env node
// Starts the published-release check without starting the release build.
//
// Two tag patterns sit one keystroke apart: `windows-build` runs on `mute-v*` and `release-verify`
// Runs on `verify/mute-v*`. A tag pushed under the wrong name starts a 3 GB Windows release build
// Nobody asked for, which is what happened on 2026-12-20. This prints which workflows a tag push
// Will start before anything is pushed, refuses a tag that would start the release build, and then
// Moves the tag onto the commit the check should run against.
//
// Usage: node --experimental-transform-types scripts/verify-release-tag.ts --version 0.10.10
// [--sha <commit>] [--push]

import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** One workflow file and the tag patterns its `push` trigger accepts. */
export interface WorkflowTrigger {
  file: string;
  patterns: string[];
  ignored: string[];
  /** A bare `push:` runs on every push, tags included. */
  anyPush: boolean;
  /** A push filtered by branches never runs for a tag. */
  branchOnly: boolean;
}

const escape = (value: string) => value.replace(/[.+^${}()|[\]\\]/g, '\\$&');

/**
 * One tag pattern the way the runner reads it: `*` stops at a slash, `**` crosses one, and `!`
 * Negates. Anything else is matched literally, so a pattern this does not understand fails closed.
 */
export function matchesTagPattern(pattern: string, tag: string): boolean {
  let source = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index]!;
    if (character === '*') {
      if (pattern[index + 1] === '*') {
        source += '.*';
        index += 1;
      } else source += '[^/]*';
    } else if (character === '?') source += '[^/]';
    else source += escape(character);
  }
  return new RegExp(`^${source}$`).test(tag);
}

/**
 * A pattern list the way the runner reads it: the last pattern that matches decides, so a negated
 * Pattern after a matching one keeps the tag out.
 */
export function matchesPatterns(patterns: string[], tag: string): boolean {
  let matched = false;
  for (const pattern of patterns) {
    const negated = pattern.startsWith('!');
    const source = negated ? pattern.slice(1) : pattern;
    if (matchesTagPattern(source, tag)) matched = !negated;
  }
  return matched;
}

/** The `push` trigger of one parsed workflow file, or nothing when it has none. */
export function pushTriggerOf(file: string, document: unknown): WorkflowTrigger | null {
  const on = (document as { on?: unknown } | null)?.on;
  if (!on) return null;
  const events = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on as object);
  if (!events.includes('push')) return null;
  const push =
    typeof on === 'object' && !Array.isArray(on) ? (on as Record<string, unknown>).push : null;
  const settings = (push ?? {}) as Record<string, unknown>;
  const list = (value: unknown) =>
    Array.isArray(value) ? value.map(String) : typeof value === 'string' ? [value] : [];
  const patterns = list(settings.tags);
  const ignored = list(settings['tags-ignore']);
  const branches = list(settings.branches).length + list(settings['branches-ignore']).length;
  return {
    file,
    patterns,
    ignored,
    anyPush: push === null || typeof push !== 'object' ? push !== undefined : false,
    branchOnly: patterns.length === 0 && branches > 0,
  };
}

/** Every workflow file in a directory, with the tag patterns its push trigger accepts. */
export async function readWorkflowTriggers(directory: string): Promise<WorkflowTrigger[]> {
  const names = (await readdir(directory)).filter((name) => /\.ya?ml$/.test(name)).sort();
  const triggers: WorkflowTrigger[] = [];
  for (const name of names) {
    const trigger = pushTriggerOf(name, parse(await readFile(join(directory, name), 'utf8')));
    if (trigger) triggers.push(trigger);
  }
  return triggers;
}

/**
 * The workflows a tag push starts. A push filtered by branches is not one of them: a tag is not a
 * Branch. Path filters do not apply either, because a tag carries no changed files.
 */
export function workflowsStartedByTag(workflows: WorkflowTrigger[], tag: string): string[] {
  return workflows
    .filter((workflow) => {
      if (workflow.ignored.length && matchesPatterns(workflow.ignored, tag)) return false;
      if (workflow.patterns.length) return matchesPatterns(workflow.patterns, tag);
      return workflow.anyPush && !workflow.branchOnly;
    })
    .map((workflow) => workflow.file);
}

/** The tag that starts the published-release check. */
export function verifyTagFor(version: string): string {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
    throw new Error(`"${version}" is not a release version like 0.10.10.`);
  return `verify/mute-v${version}`;
}

/** The tag that starts the release build, kept here so a caller never assembles it by hand. */
export function releaseTagFor(version: string): string {
  return `mute-v${version}`;
}

export interface TagPlan {
  tag: string;
  sha: string;
  started: string[];
  command: string[];
}

/**
 * The plan for one tag push, refusing a tag that starts the release build. The release build is
 * The one thing a check must never start: it publishes assets, so a stray run is a stray release.
 */
export function planTagPush(options: {
  tag: string;
  sha: string;
  workflows: WorkflowTrigger[];
  releaseBuild: string;
}): TagPlan {
  const started = workflowsStartedByTag(options.workflows, options.tag);
  if (started.includes(options.releaseBuild))
    throw new Error(
      `The tag ${options.tag} starts ${options.releaseBuild}, which publishes a release. Use a tag that only starts the check.`,
    );
  if (!started.length)
    throw new Error(`The tag ${options.tag} starts no workflow, so it proves nothing.`);
  return {
    tag: options.tag,
    sha: options.sha,
    started,
    command: ['git', 'tag', '-f', options.tag, options.sha],
  };
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const version = argument('version');
  const directory = join(process.cwd(), '.github/workflows');
  if (!version) {
    console.error('verify-release-tag: --version is required, for example --version 0.10.10');
    process.exit(2);
  }
  const sha =
    argument('sha') ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  try {
    const plan = planTagPush({
      tag: verifyTagFor(version),
      sha,
      workflows: await readWorkflowTriggers(directory),
      releaseBuild: 'windows-build.yml',
    });
    console.log(`${plan.tag} -> ${plan.sha}`);
    console.log(`it starts: ${plan.started.join(', ')}`);
    console.log(`then: ${plan.command.join(' ')}`);
    if (process.argv.includes('--push')) {
      execFileSync('git', ['tag', '-f', plan.tag, plan.sha], { stdio: 'inherit' });
      execFileSync('git', ['push', '-f', 'origin', `refs/tags/${plan.tag}`], { stdio: 'inherit' });
      console.log(`pushed ${plan.tag}`);
    } else console.log('nothing pushed: add --push to move the tag');
  } catch (error) {
    console.error(`verify-release-tag: ${(error as Error).message}`);
    process.exit(1);
  }
}

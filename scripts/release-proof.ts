#!/usr/bin/env node
// Proves a published release is the tag's own build, or refuses it by name.
//
// The question a release has to answer about itself is whether the file a person downloads is the
// Build of the commit the tag points at. Every check in `release-verify` stopped one link short: it
// Hashed the installer against the manifest, and the manifest names the commit it was built from,
// But nothing compared that commit with the tag. So a release built from any commit passed. On
// 0.10.26 the tag was pushed at 0e2a9f0f, that build failed at the publish step, the tag was moved
// To 83f0459a and the release was rebuilt; had the first build published, every check in the job
// Would have been green on a release that is not the tag's.
//
// This closes the chain and prints what it rests on: tag -> commit, commit -> manifest.source,
// Manifest -> the bytes GitHub says it holds, and both published records of those bytes (the
// Manifest and SHA256SUMS) against each other.
//
// Usage: node --experimental-transform-types scripts/release-proof.ts --tag mute-v0.10.26
// [--repo owner/name] [--manifest path] [--installer path]

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A release this proof refuses, with the reason a person can act on. */
export class ReleaseProblem extends Error {}

export interface ReleaseAsset {
  name: string;
  /** GitHub's own sha256 of the bytes as uploaded, without the `sha256:` prefix. */
  digest: string;
  size: number;
}

export interface ReleaseInput {
  tag: string;
  tagCommit: string;
  manifest: unknown;
  /** The text of the published SHA256SUMS asset. */
  sums: string;
  assets: ReleaseAsset[];
  /** The installer on this machine, hashed after it was downloaded from the release. */
  installer: { bytes: number; sha256: string };
}

interface Manifest {
  version: string;
  source: string;
  platform: string;
  installer: { file: string; bytes: number; sha256: string };
  runtime: { file: string; bytes: number; sha256: string };
}

const digestPattern = /^[a-f0-9]{64}$/;
const commitPattern = /^[a-f0-9]{40}$/;
const releaseTagPattern = /^mute-v((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))$/;

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * The commit a tag ref resolves to. A lightweight tag points at the commit; an annotated tag points
 * at a tag object that points at the commit, and its own object is passed in.
 */
export function commitOfRef(ref: unknown, tagObject?: unknown): string {
  const target = record(record(ref)?.object);
  if (!target) throw new ReleaseProblem('the tag ref has no object to resolve');
  if (target.type === 'commit' && typeof target.sha === 'string') return target.sha;
  if (target.type !== 'tag')
    throw new ReleaseProblem(`the tag ref points at a ${String(target.type)}, not a commit`);
  const inner = record(record(tagObject)?.object);
  if (!inner || inner.type !== 'commit' || typeof inner.sha !== 'string')
    throw new ReleaseProblem('the annotated tag does not resolve to a commit');
  return inner.sha;
}

/** The published checksums, by file name. */
export function checksums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/.exec(line.trim());
    if (match) sums.set(match[2]!, match[1]!);
  }
  return sums;
}

function manifestOf(value: unknown): Manifest {
  const manifest = record(value) as Manifest | null;
  const installer = record(record(value)?.installer);
  const runtime = record(record(value)?.runtime);
  if (
    !manifest ||
    typeof manifest.version !== 'string' ||
    typeof manifest.source !== 'string' ||
    !commitPattern.test(manifest.source) ||
    !installer ||
    typeof installer.file !== 'string' ||
    typeof installer.sha256 !== 'string' ||
    !digestPattern.test(installer.sha256) ||
    typeof installer.bytes !== 'number' ||
    !runtime ||
    typeof runtime.file !== 'string' ||
    typeof runtime.sha256 !== 'string' ||
    !digestPattern.test(runtime.sha256) ||
    typeof runtime.bytes !== 'number'
  )
    throw new ReleaseProblem('the release manifest is not a manifest this repository writes');
  return manifest;
}

function assetOf(assets: ReleaseAsset[], name: string): ReleaseAsset {
  const asset = assets.find((entry) => entry.name === name);
  if (!asset)
    throw new ReleaseProblem(`the release has no ${name}, so it does not publish what it names`);
  return asset;
}

/**
 * Compares the release with the tag and refuses the first link that does not hold. Returns the
 * assumptions to print, so a log carries what the proof rests on beside the answer.
 */
export function proveRelease(input: ReleaseInput): string[] {
  const tagged = releaseTagPattern.exec(input.tag);
  if (!tagged) throw new ReleaseProblem(`"${input.tag}" is not a release tag like mute-v0.10.26`);
  const manifest = manifestOf(input.manifest);
  if (manifest.version !== tagged[1])
    throw new ReleaseProblem(
      `the release says version ${manifest.version} and the tag says ${tagged[1]}`,
    );
  // The link every other check in the release path was missing.
  if (manifest.source !== input.tagCommit)
    throw new ReleaseProblem(
      `the release says it was built from ${manifest.source}, and the tag ${input.tag} points at ${input.tagCommit}. These are not the same build, so the installer a person downloads is not the tag's.`,
    );
  if (input.installer.sha256 !== manifest.installer.sha256)
    throw new ReleaseProblem(
      `the installer on this machine is ${input.installer.sha256.slice(0, 12)} and the manifest says ${manifest.installer.sha256.slice(0, 12)}`,
    );
  if (input.installer.bytes !== manifest.installer.bytes)
    throw new ReleaseProblem(
      `the installer on this machine is ${input.installer.bytes} bytes and the manifest says ${manifest.installer.bytes}`,
    );
  const installer = assetOf(input.assets, manifest.installer.file);
  if (installer.digest !== manifest.installer.sha256)
    throw new ReleaseProblem(
      `GitHub holds ${manifest.installer.file} as ${installer.digest.slice(0, 12)} and the manifest says ${manifest.installer.sha256.slice(0, 12)}`,
    );
  if (installer.size !== manifest.installer.bytes)
    throw new ReleaseProblem(
      `GitHub holds ${installer.size} bytes of ${manifest.installer.file} and the manifest says ${manifest.installer.bytes}`,
    );
  const sums = checksums(input.sums);
  const fromSums = sums.get(manifest.installer.file);
  if (fromSums !== manifest.installer.sha256)
    throw new ReleaseProblem(
      `SHA256SUMS says ${String(fromSums).slice(0, 12)} for ${manifest.installer.file} and the manifest says ${manifest.installer.sha256.slice(0, 12)}`,
    );
  const pack = sums.get(manifest.runtime.file);
  if (pack !== manifest.runtime.sha256)
    throw new ReleaseProblem(
      `SHA256SUMS says ${String(pack).slice(0, 12)} for ${manifest.runtime.file} and the manifest says ${manifest.runtime.sha256.slice(0, 12)}`,
    );
  // The pack is too large for one release file, so it ships in parts. Their digests have to be the
  // Published ones and their bytes have to add up to the pack the manifest names, or the installer
  // Joins something nobody published.
  const parts = input.assets.filter((asset) =>
    asset.name.startsWith(`${manifest.runtime.file}.part`),
  );
  if (parts.length) {
    let total = 0;
    for (const part of parts) {
      const published = sums.get(part.name);
      if (published !== part.digest)
        throw new ReleaseProblem(
          `SHA256SUMS says ${String(published).slice(0, 12)} for ${part.name} and GitHub holds ${part.digest.slice(0, 12)}`,
        );
      total += part.size;
    }
    if (total !== manifest.runtime.bytes)
      throw new ReleaseProblem(
        `the ${parts.length} published parts are ${total} bytes and the manifest's pack is ${manifest.runtime.bytes}, so the parts are not the pack`,
      );
  } else {
    const whole = assetOf(input.assets, manifest.runtime.file);
    if (whole.digest !== manifest.runtime.sha256)
      throw new ReleaseProblem(
        `GitHub holds ${manifest.runtime.file} as ${whole.digest.slice(0, 12)} and the manifest says ${manifest.runtime.sha256.slice(0, 12)}`,
      );
  }
  return [
    `tag ${input.tag}`,
    `commit ${input.tagCommit}`,
    `version ${manifest.version}`,
    `installer ${manifest.installer.sha256} (${manifest.installer.bytes} bytes)`,
    `runtime pack ${manifest.runtime.sha256} (${manifest.runtime.bytes} bytes in ${parts.length || 1} part(s))`,
    'SHA256SUMS and the manifest agree with each other and with the bytes GitHub holds',
  ];
}

export function digestOf(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function argument(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? undefined : argv[index + 1];
}

function gh(args: string[]): string {
  return execFileSync('gh', args, { encoding: 'utf8' });
}

function main(): number {
  const argv = process.argv.slice(2);
  const tag = argument(argv, 'tag') ?? process.env.TAG;
  const repo = argument(argv, 'repo') ?? process.env.GITHUB_REPOSITORY;
  if (!tag || !repo) {
    console.error('release-proof: --tag and --repo (or TAG and GITHUB_REPOSITORY) are required');
    return 2;
  }
  const temp = process.env.RUNNER_TEMP ?? tmpdir();
  const manifestPath = argument(argv, 'manifest') ?? join(temp, 'release-win32-x64.json');
  const installerPath = argument(argv, 'installer') ?? join(temp, 'mute-Setup-x64.exe');
  const directory = mkdtempSync(join(tmpdir(), 'mute-release-proof-'));
  try {
    const ref: unknown = JSON.parse(gh(['api', `repos/${repo}/git/ref/tags/${tag}`]));
    const target = record(record(ref)?.object);
    const tagObject: unknown =
      target?.type === 'tag'
        ? JSON.parse(gh(['api', `repos/${repo}/git/tags/${String(target.sha)}`]))
        : undefined;
    const tagCommit = commitOfRef(ref, tagObject);
    const release = record(JSON.parse(gh(['api', `repos/${repo}/releases/tags/${tag}`])));
    const assets: ReleaseAsset[] = (Array.isArray(release?.assets) ? release.assets : []).map(
      (entry: unknown) => {
        const asset = record(entry) ?? {};
        return {
          name: String(asset.name),
          digest: String(asset.digest ?? '').replace(/^sha256:/, ''),
          size: Number(asset.size),
        };
      },
    );
    gh([
      'release',
      'download',
      tag,
      '--repo',
      repo,
      '--pattern',
      'SHA256SUMS',
      '--dir',
      directory,
      '--clobber',
    ]);
    const lines = proveRelease({
      tag,
      tagCommit,
      manifest: JSON.parse(readFileSync(manifestPath, 'utf8')),
      sums: readFileSync(join(directory, 'SHA256SUMS'), 'utf8'),
      assets,
      installer: { bytes: statSync(installerPath).size, sha256: digestOf(installerPath) },
    });
    for (const line of lines) console.log(`release-proof: ${line}`);
    console.log(`release-proof: ${tag} is the build of ${tagCommit}`);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### ${tag} is the build of ${tagCommit}\n\n${lines.map((line) => `- ${line}`).join('\n')}\n\n`,
      );
    return 0;
  } catch (error) {
    if (!(error instanceof ReleaseProblem)) throw error;
    console.error(`release-proof: ${error.message}`);
    return 1;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1]?.endsWith('release-proof.ts')) process.exit(main());

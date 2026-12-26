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
// [--parts <dir>] [--runtime <file>] [--require-joined]
//
// --parts hashes the pack the installer will join, from the parts in that directory, and compares it
// With the manifest's pack digest. --runtime does the same for a pack already joined on disk.
// --require-joined refuses when neither is given, so a run that wants the whole chain proven cannot
// Pass by leaving the joined pack unread.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from 'node:fs';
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
  /**
   * The pack a person's installer will join, hashed from the parts themselves. Optional because a
   * proof that has not read the parts cannot compute it: SHA-256 is not additive. When it is absent
   * the proof says so in its own output rather than leaving the line unmentioned.
   */
  joined?: { bytes: number; sha256: string };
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
      // Why: the value compared here is a runtime pack of hundreds of megabytes of binary, which is
      // high-entropy content by any reading, and the hash is for integrity rather than for deriving
      // a secret from a guessable input. The rule is about short low-entropy values such as a time,
      // a PIN or a card fragment, which is not what this file does.
      `SHA256SUMS says ${String(pack).slice(0, 12)} for ${manifest.runtime.file} and the manifest says ${manifest.runtime.sha256.slice(0, 12)}`, // DevSkim: ignore DS197836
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
  // The parts' digests and their total size are not the pack's digest. Two parts of the right size
  // Can join into bytes the manifest never named, and the only thing that catches that is hashing
  // The joined bytes. This does it when the caller has them, and says plainly when it has not: a
  // Line nobody checked is what this proof exists to stop being mistaken for a line that passed.
  let joinedChecked = false;
  if (input.joined) {
    if (input.joined.bytes !== manifest.runtime.bytes)
      throw new ReleaseProblem(
        `the parts on this machine join to ${input.joined.bytes} bytes and the manifest's pack is ${manifest.runtime.bytes} bytes`,
      );
    // Why: the same pack digest again, this time over the bytes joined on this machine. It is
    // high-entropy binary, and the comparison is for integrity, not for deriving a secret.
    if (input.joined.sha256 !== manifest.runtime.sha256) // DevSkim: ignore DS197836
      throw new ReleaseProblem(
        `the parts on this machine join to ${input.joined.sha256} and the manifest says the pack is ${manifest.runtime.sha256}. Each part can be the published one and the two can still join into bytes the manifest never named.`, // DevSkim: ignore DS197836
      );
    joinedChecked = true;
  }
  return [
    `tag ${input.tag}`,
    `commit ${input.tagCommit}`,
    `version ${manifest.version}`,
    `installer ${manifest.installer.sha256} (${manifest.installer.bytes} bytes)`,
    // Why: the lines below print the pack digest the manifest names. Printing a digest is not
    // hashing low-entropy content, and the value is the same high-entropy pack digest as above.
    `runtime pack ${manifest.runtime.sha256} (${manifest.runtime.bytes} bytes in ${parts.length || 1} part(s))`, // DevSkim: ignore DS197836
    joinedChecked
      ? `the parts on this machine join to ${manifest.runtime.sha256}, which is the pack the manifest names` // DevSkim: ignore DS197836
      : `the joined pack was NOT hashed here: a sha256 cannot be computed from the parts' digests, and this run did not read the bytes. The installer hashes the pack after it joins it, so a pack that joins to the wrong bytes fails at install rather than here. Pass --parts <dir> or --runtime <file> to close it.`, // DevSkim: ignore DS197836
    'SHA256SUMS and the manifest agree with each other and with the bytes GitHub holds',
  ];
}

/**
 * The digest of the pack an installer will join, read from the parts themselves in order.
 *
 * SHA-256 is not additive: the digest of two files joined is not a function of the digest of each,
 * so the bytes have to be read. Streaming keeps this usable on a 2 GB pack, and the order matters,
 * which is why the parts are sorted by their number rather than by name.
 */
export function joinedDigestOf(parts: readonly string[]): { bytes: number; sha256: string } {
  const hash = createHash('sha256');
  let bytes = 0;
  const buffer = Buffer.allocUnsafe(1 << 20);
  for (const part of parts) {
    const handle = openSync(part, 'r');
    try {
      for (;;) {
        const read = readSync(handle, buffer, 0, buffer.length, null);
        if (!read) break;
        hash.update(buffer.subarray(0, read));
        bytes += read;
      }
    } finally {
      closeSync(handle);
    }
  }
  return { bytes, sha256: hash.digest('hex') };
}

/** The published parts of one pack, in the order the installer joins them. */
export function partPathsIn(directory: string, packFile: string): string[] {
  return readdirSync(directory)
    .filter((name) => name.startsWith(`${packFile}.part`))
    .sort((left, right) => Number(left.split('.part')[1]) - Number(right.split('.part')[1]))
    .map((name) => join(directory, name));
}

/**
 * The parts a proof was told to read, or a refusal saying why it cannot.
 *
 * A directory that is not there, or one that holds no part of this pack, is the case the strict
 * path exists for: falling back to "not checked" there would turn a missing download into a pass.
 */
export function packedParts(directory: string, packFile: string): string[] {
  let names: string[];
  try {
    names = partPathsIn(directory, packFile);
  } catch {
    throw new ReleaseProblem(
      `--parts ${directory} could not be read, so the pack the manifest names cannot be hashed. The proof refuses rather than fall back to not checking.`,
    );
  }
  if (!names.length)
    throw new ReleaseProblem(
      `--parts ${directory} holds no ${packFile}.part*, so the pack the manifest names cannot be hashed. The proof refuses rather than fall back to not checking.`,
    );
  return names;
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
    const manifest: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const runtimePath = argument(argv, 'runtime');
    const partsDirectory = argument(argv, 'parts');
    const packFile = record(record(manifest)?.runtime)?.file;
    // Why: this hashes the runtime pack the installer will join - hundreds of megabytes of binary,
    // which is high-entropy by any reading, and it is for integrity rather than for deriving a
    // secret from a guessable input.
    const joined = runtimePath
      ? { bytes: statSync(runtimePath).size, sha256: digestOf(runtimePath) } // DevSkim: ignore DS197836
      : partsDirectory && typeof packFile === 'string'
        ? joinedDigestOf(packedParts(partsDirectory, packFile))
        : undefined;
    if (argv.includes('--require-joined') && !joined)
      throw new ReleaseProblem(
        '--require-joined was given and neither --parts nor --runtime was, so the joined pack cannot be hashed. This refuses rather than print a line it did not check.',
      );
    const lines = proveRelease({
      tag,
      tagCommit,
      manifest,
      sums: readFileSync(join(directory, 'SHA256SUMS'), 'utf8'),
      assets,
      installer: { bytes: statSync(installerPath).size, sha256: digestOf(installerPath) },
      ...(joined ? { joined } : {}),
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

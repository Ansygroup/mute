#!/usr/bin/env node
/*
 * What a release must be before its tag is worth anything.
 *
 * Two questions, and neither is answerable by reading the release page:
 *
 * 1. Is the commit the tag points at the commit that is actually current? On 1 January the tag for
 *    0.10.31 pointed at a commit main had already moved past, so the release described itself
 *    correctly - the manifest named its own commit, the body named the same one, every asset matched
 *    its hash - and was still undeliverable, because the fix that made its split runtime
 *    downloadable had landed after the cut. A release that is internally honest and externally stale is worse than one that
 *    fails loudly. Being behind main now is not that failure, though: every release drifts the
 *    moment main moves, so the question is whether it was behind when the release published. The
 *    commits main gained since the cut carry their own dates, so this splits them at the publish
 *    time and refuses only the ones that were already there - and says the number either way.
 *
 * 2. Do the bytes a person downloads hash to what the manifest says? Each part is checked against
 *    the release's own list, and then the parts are hashed in order and compared to the joined
 *    file's sha256. The arithmetic (parts add up to the pack) is not that check: it proves the sizes
 *    and says nothing about the bytes, which is the same shape as every other check tonight that
 *    could not see what it was checking. The 2 GB is read and discarded, never written.
 *
 * Usage: node preflight.mjs <tag> [--allow-behind] [--no-download]
 * Exit 0 only when every check passes. Every refusal names the check and the values it saw.
 */
import { createHash } from 'node:crypto';

const repository = process.env.MUTE_RELEASE_REPOSITORY || 'Ansygroup/mute';
const tag = process.argv[2];
const allowBehind = process.argv.includes('--allow-behind');
const noDownload = process.argv.includes('--no-download');
/* The API base, so the same script can be run against a stub that serves one release exactly. */
const endpointIndex = process.argv.indexOf('--endpoint');
const endpoint =
  endpointIndex === -1
    ? 'https://api.github.com'
    : String(process.argv[endpointIndex + 1] ?? '').replace(/\/$/, '');
if (!tag) {
  console.error('usage: node preflight.mjs <tag> [--allow-behind] [--no-download]');
  process.exit(2);
}

const api = `${endpoint}/repos/${repository}`;
const bust = () => `cb=${Date.now()}${Math.random().toString(16).slice(2)}`;
/* Unauthenticated reads are 60 an hour, which one release uses a third of. A token is used when
 * there is one so the same script runs in a job without a rate limit to think about. */
const authorization = process.env.MUTE_RELEASE_TOKEN
  ? { authorization: `Bearer ${process.env.MUTE_RELEASE_TOKEN}` }
  : {};
/*
 * Every read refuses in the same words. A thrown error here leaves a stack trace on the console and
 * the reason buried in it: the first run of this script against a tag whose release did not exist
 * yet printed `at async file:///...preflight.mjs:90:17` and nothing else, which reads like a broken
 * script rather than a release that is not there. The exit code is the same either way; the sentence
 * is the difference between a refusal someone can act on and one they have to go looking for.
 */
async function json(url) {
  let response;
  try {
    response = await fetch(`${url}${url.includes('?') ? '&' : '?'}${bust()}`, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'mute-release-preflight',
        ...authorization,
      },
    });
  } catch (cause) {
    fail(`${url} could not be reached (${cause.message})`, 2);
  }
  if (!response.ok) fail(`${url} answered HTTP ${response.status}`, 2);
  return response.json();
}
async function text(url) {
  let response;
  try {
    response = await fetch(url, {
      headers: { 'user-agent': 'mute-release-preflight', ...authorization },
    });
  } catch (cause) {
    fail(`${url} could not be reached (${cause.message})`, 2);
  }
  if (!response.ok) fail(`${url} answered HTTP ${response.status}`, 2);
  return response.text();
}
/* A release that is wrong and a read that did not happen are different refusals: 1 is the release,
 * 2 is this script being unable to see it. The sentence is the same shape either way. */
const fail = (message, code = 1) => {
  console.error(`REFUSED: ${message}`);
  process.exit(code);
};
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/* 1. the tag, the commit, and how far behind main it is */
const ref = await json(`${api}/git/ref/tags/${encodeURIComponent(tag)}`);
let commit = ref.object.sha;
if (ref.object.type === 'tag') {
  const annotated = await json(`${api}/git/tags/${ref.object.sha}`);
  commit = annotated.object.sha;
}
const main = await json(`${api}/git/ref/heads/main`);
/*
 * `compare/BASE...HEAD` reports how HEAD stands against BASE, so with the tag as the base and main
 * as the head, `ahead_by` is how far main has moved past the tag - which is how far behind the tag
 * is. Reading `behind_by` here inverts the whole check and lets a stale tag through; the first run
 * of this script did exactly that and printed "0 behind and 40 ahead" for a tag that was 40 behind.
 */
const comparison = await json(`${api}/compare/${commit}...${main.object.sha}`);
const behind = comparison.ahead_by ?? 0;
const ahead = comparison.behind_by ?? 0;
console.log(`tag ${tag} -> ${commit}`);
console.log(`main ${main.object.sha}, the tag is ${behind} commits behind and ${ahead} ahead`);

/* 2. the release, its assets, and what the manifest says they are */
const release = await json(`${api}/releases/tags/${encodeURIComponent(tag)}`);
if (release.draft) fail('the release is a draft');

/*
 * Drift after the cut is the normal state of a release, so "behind main" alone is not a defect, and
 * refusing on it sends the next reader looking for a problem in a release that is fine. The
 * question is whether it was behind when it published.
 *
 * A commit's own date cannot answer that: it says when the commit was written, not when it reached
 * main, so a branch merged after the release carries dates from before it. What does carry a
 * landing time is main's first-parent chain - each entry there is the merge or push that put a set
 * of commits on main - so this walks that chain from main's tip back to the tag and counts the
 * entries that landed before the release published. The publish time is the release's own, so the
 * answer does not change with when this script runs.
 */
async function landedSince(commit) {
  const entries = [];
  let cursor = main.object.sha;
  for (let step = 0; step < 100; step += 1) {
    if (!cursor || cursor === commit) return { reached: true, entries };
    entries.push(await json(`${api}/commits/${cursor}`));
    cursor = entries[entries.length - 1].parents?.[0]?.sha;
  }
  return { reached: false, entries };
}

if (behind > 0 && !allowBehind) {
  const published = release.published_at ? Date.parse(release.published_at) : NaN;
  if (Number.isNaN(published))
    fail(
      `the tag is ${behind} commits behind main and this release has not published, so there is no later moment at which that drift would have been expected. A release is cut from main's tip: ${behind} behind now is expected after a cut, not before one.`,
    );
  const { reached, entries } = await landedSince(commit);
  if (!reached)
    fail(
      `the tag is ${behind} commits behind main and main's chain did not reach ${commit} in 100 steps, so this cannot say which of those commits were already there when the release published at ${release.published_at}.`,
    );
  const atPublish = entries.filter((entry) => Date.parse(entry.commit.committer.date) <= published);
  if (atPublish.length > 0) {
    const named = atPublish
      .map((entry) => `${entry.sha.slice(0, 9)} (${entry.commit.committer.date})`)
      .join(', ');
    fail(
      `the tag was ${atPublish.length} commits behind main when the release published at ${release.published_at}: ${named}. A release cut from a commit that was already behind ships code nobody has reviewed since, and 0.10.31 shipped that way.`,
    );
  }
  console.log(
    `${behind} behind now, which is expected after a cut: main has taken ${entries.length} ${entries.length === 1 ? 'commit' : 'commits'} since the tag, and ${entries.length === 1 ? 'it landed' : 'they all landed'} after the release published at ${release.published_at}, so the tag was current when it mattered.`,
  );
}

const assets = new Map(release.assets.map((asset) => [asset.name, asset]));
const asset = (name) => {
  const found = assets.get(name);
  if (!found) fail(`the release has no asset named ${name}`);
  return found;
};
const manifest = JSON.parse(await text(asset('release-win32-x64.json').browser_download_url));
const runtime = JSON.parse(await text(asset('runtime-release.json').browser_download_url));
const sums = new Map(
  (await text(asset('SHA256SUMS-win32-x64').browser_download_url))
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((pair) => pair.length === 2 && pair[0])
    .map(([hash, name]) => [name, hash]),
);
console.log(
  `release ${release.id}, ${release.assets.length} assets, manifest says version ${manifest.version} from ${manifest.source}`,
);
if (manifest.source !== commit)
  fail(`the manifest says it was built from ${manifest.source} and the tag points at ${commit}`);
if (
  runtime.archive.file !== manifest.runtime.file ||
  runtime.archive.bytes !== manifest.runtime.bytes
)
  fail('runtime-release.json and release-win32-x64.json disagree about the pack');
if (runtime.archive.sha256 !== manifest.runtime.sha256)
  fail('runtime-release.json and release-win32-x64.json disagree about the pack hash');

/* the installer: manifest, sums file and the asset itself must agree */
/*
 * Only the installer is an asset of its own. The pack the manifest names is the joined file, and a
 * release that carries it split never uploads that name at all - the parts below are its bytes. The
 * first run of this script asked for the pack as an asset and refused a release that was complete.
 */
for (const [what, expected] of [['installer', manifest.installer]]) {
  const found = asset(expected.file);
  if (found.size !== expected.bytes)
    fail(`the ${what} is ${found.size} bytes and the manifest says ${expected.bytes}`);
  if (found.digest && found.digest !== `sha256:${expected.sha256}`)
    fail(`the ${what} digest is ${found.digest} and the manifest says ${expected.sha256}`);
  const listed = sums.get(expected.file);
  if (listed && listed !== expected.sha256)
    fail(`SHA256SUMS says the ${what} is ${listed} and the manifest says ${expected.sha256}`);
}

/* the parts: named, sized, summed, and hashed against the release's own list */
const parts = runtime.parts ?? [];
if (!parts.length)
  fail('the manifest names no parts, so there is nothing to join and this is the wrong shape');
const total = parts.reduce((sum, part) => sum + part.bytes, 0);
if (total !== runtime.archive.bytes)
  fail(`the parts are ${total} bytes and the pack is ${runtime.archive.bytes}`);
for (const part of parts) {
  const found = asset(part.path);
  if (found.size !== part.bytes)
    fail(`${part.path} is ${found.size} bytes and the manifest says ${part.bytes}`);
  const listed = sums.get(part.path);
  if (!listed) fail(`${part.path} has no line in SHA256SUMS`);
  if (found.digest && found.digest !== `sha256:${listed}`)
    fail(`${part.path} digest is ${found.digest} and SHA256SUMS says ${listed}`);
}
console.log(
  `parts: ${parts.map((part) => `${part.path} ${part.bytes}`).join(', ')} = ${total} bytes`,
);

/* The Linux side, checked the same way, because it was not checked at all.
 *
 * This script read `release-win32-x64.json`, `runtime-release.json` and `SHA256SUMS-win32-x64` and then
 * printed "OK: <tag> is current, and its bytes are the bytes its manifest names" - a sentence about
 * the whole release that had looked at one platform. A Linux reader downloads a 2.8 GB archive that
 * nothing here had hashed: the release page, the manifest and the sums file could all have disagreed
 * about it and the preflight would have called the release verified.
 *
 * The Linux manifest names the joined archive and not the parts, so the parts are found by that name:
 * a release that carries the archive split has assets called `<archive>.partN`. Either shape is
 * accepted, and whichever is there is hashed in order against `archive.sha256`. */
const linuxManifest = JSON.parse(await text(asset('release-linux-x64.json').browser_download_url));
const linuxSums = new Map(
  (await text(asset('SHA256SUMS-linux-x64').browser_download_url))
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((pair) => pair.length === 2 && pair[0])
    .map(([hash, name]) => [name, hash]),
);
if (linuxManifest.source !== commit)
  fail(
    `the linux manifest says it was built from ${linuxManifest.source} and the tag points at ${commit}`,
  );
const listedLinux = linuxSums.get(linuxManifest.archive.file);
if (listedLinux !== linuxManifest.archive.sha256)
  fail(
    `SHA256SUMS-linux-x64 says ${linuxManifest.archive.file} is ${listedLinux ?? '(not listed)'} and the manifest says ${linuxManifest.archive.sha256}`,
  );
const linuxPartPattern = new RegExp(
  `^${linuxManifest.archive.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.part\\d+$`,
);
const linuxParts = release.assets
  .filter((entry) => linuxPartPattern.test(entry.name))
  .sort(
    (left, right) =>
      Number(left.name.split('.part').at(-1)) - Number(right.name.split('.part').at(-1)),
  );
const wholeLinux = release.assets.find((entry) => entry.name === linuxManifest.archive.file);
if (!linuxParts.length && !wholeLinux)
  fail(
    `the release carries neither ${linuxManifest.archive.file} nor its parts, so the linux download is not there`,
  );
const linuxBytes = linuxParts.length
  ? linuxParts.reduce((sum, part) => sum + part.size, 0)
  : wholeLinux.size;
if (linuxBytes !== linuxManifest.archive.bytes)
  fail(
    `the linux ${linuxParts.length ? 'parts are' : 'archive is'} ${linuxBytes} bytes and the manifest says ${linuxManifest.archive.bytes}`,
  );
console.log(
  `linux: ${linuxParts.length ? `${linuxParts.length} part(s)` : linuxManifest.archive.file}, ${linuxBytes} bytes`,
);

/* 3. the bytes: hash the parts in order and compare to the pack's hash */
if (noDownload) {
  console.log('skipped the join hash (--no-download): the parts are checked individually only');
  process.exit(0);
}
const joined = createHash('sha256');
for (const part of parts) {
  const response = await fetch(asset(part.path).browser_download_url);
  if (!response.ok) fail(`${part.path} answered HTTP ${response.status}`);
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    joined.update(chunk);
  }
  if (bytes !== part.bytes)
    fail(`${part.path} streamed ${bytes} bytes and the manifest says ${part.bytes}`);
  console.log(`${part.path}: ${bytes} bytes read`);
}
const digest = joined.digest('hex');
if (digest !== runtime.archive.sha256)
  fail(`the joined parts hash to ${digest} and the manifest says ${runtime.archive.sha256}`);
console.log(`joined: ${digest} - the windows pack a person installs`);

/* And the linux bytes, read the same way and compared to the same kind of digest. */
const linuxHash = createHash('sha256');
const linuxSources = linuxParts.length ? linuxParts : [wholeLinux];
for (const entry of linuxSources) {
  const response = await fetch(entry.browser_download_url);
  if (!response.ok) fail(`${entry.name} answered HTTP ${response.status}`);
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    linuxHash.update(chunk);
  }
  if (bytes !== entry.size)
    fail(`${entry.name} streamed ${bytes} bytes and the release says ${entry.size}`);
  console.log(`${entry.name}: ${bytes} bytes read`);
}
const linuxDigest = linuxHash.digest('hex');
if (linuxDigest !== linuxManifest.archive.sha256)
  fail(
    `the linux bytes hash to ${linuxDigest} and the manifest says ${linuxManifest.archive.sha256}`,
  );
console.log(`joined: ${linuxDigest} - the linux archive a person extracts`);
console.log(`OK: ${tag} is current, and both platforms' bytes are the bytes their manifests name.`);

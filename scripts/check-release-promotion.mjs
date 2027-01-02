#!/usr/bin/env node
/*
 * A release becomes `latest` only when every platform's assets are on it, and this is the only thing
 * that says so.
 *
 * The defect it exists for: both build workflows publish with `softprops/action-gh-release` and
 * neither passes `prerelease`, so whichever platform finishes first publishes a non-prerelease
 * release. On 0.10.33 that was Linux at 19:50:50Z; the Windows installer arrived at 19:59:07Z. For
 * eight minutes `latest` was a release with no Windows installer on it, and the person who downloaded
 * in that window got a file that could not install.
 *
 * So: both workflows publish `prerelease: true`, and this runs after both have finished. It reads
 * every platform's manifest from the release itself, checks that each file the manifest names is
 * present with the size and digest the manifest states, and only then flips the release to
 * `prerelease: false` and `make_latest: true`.
 *
 * It refuses on four things, and they are different defects:
 *   unbuilt    - no packaged Windows build ran green on the commit being released;
 *   unproven   - the green build ran the open walk, so nothing on this commit proves the packaged app
 *                can prepare its computer or dictate. A tag build always runs `open`; the voice
 *                evidence can only come from a dispatch, and a release that cannot show it is a
 *                release nobody proved - which is how 0.10.33 shipped;
 *   incomplete - a file a manifest names is missing, or its size or digest does not match;
 *   stale      - the manifests on the release were built from a different commit than the tag.
 * A stale release is the 0.10.31 defect: everything internally consistent, nothing current.
 *
 * The first two are why a packaged build runs on every pull request that touches a carried file, and
 * why a release needs one voice dispatch on its own commit before it can be promoted. The
 * assets being on the release proves the upload happened; it does not prove the walk ran, and a run
 * that failed after its upload leaves the same files. So this asks the workflow runs about the commit
 * itself and names the run and the artifact it kept: a promotion says which build it promoted, not
 * only which files it found. A tag cut from a commit nobody built never gets here at all.
 *
 * What it does not cover, said here rather than discovered later: if one platform's job fails after
 * the other has published the prerelease, this never runs, so the release stays a prerelease with a
 * partial asset set. That is the correct state - it is not `latest`, nothing downloads it by default -
 * and the fix is to re-run the failed job, not to promote by hand. A prerelease that is incomplete
 * should be deleted rather than promoted.
 *
 * Usage:
 *   node scripts/check-release-promotion.mjs <tag> [--apply]
 *   node scripts/check-release-promotion.mjs <tag> --release <json> --assets <dir> --commit <sha>   (offline)
 *   --runs <json> --artifacts <json>   the workflow runs for that commit and one run's artifacts,
 *                                      as the API returns them, for the offline form
 *   --endpoint <url>   the API base, for the stub server the gate table runs against
 *   --apply            actually PATCH the release; without it the decision is printed and nothing moves
 * Exit 0 when the release may be promoted (and, with --apply, was), 1 when it must not be, 2 when the
 * inputs could not be read - which is a refusal, not a pass.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const repository = process.env.MUTE_RELEASE_REPOSITORY || 'Ansygroup/mute';
const token = process.env.MUTE_RELEASE_TOKEN;
const args = process.argv.slice(2);
const tag = args.find((value) => !value.startsWith('--'));
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : (args[index + 1] ?? true);
};
const has = (name) => args.includes(`--${name}`);

const endpoint = String(flag('endpoint', 'https://api.github.com')).replace(/\/$/, '');
const apply = has('apply');
const offlineRelease = flag('release', undefined);
const runsFile = flag('runs', undefined);
/* A fixture that can only express one run cannot see the bug this gate was written for: the run that
 * kept the voice evidence is the newest one, and a tag build is the oldest. So the flag repeats. */
const artifactsFiles = args.reduce((list, value, index) => {
  if (value === '--artifacts' && args[index + 1]) list.push(args[index + 1]);
  return list;
}, []);
const assetsDir = flag('assets', undefined);
const commit = flag('commit', undefined);

const refuse = (message, code = 1) => {
  console.error(`REFUSED: ${message}`);
  process.exit(code);
};
const headers = { accept: 'application/vnd.github+json', 'user-agent': 'mute-promote-release' };
if (token) headers.authorization = `Bearer ${token}`;

if (!tag) refuse('no tag was given', 2);

async function api(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers: { ...headers, ...(options.headers ?? {}) },
    });
  } catch (cause) {
    refuse(`${url} could not be reached (${cause.message})`, 2);
  }
  if (!response.ok) refuse(`${url} answered HTTP ${response.status}`, 2);
  return response.json();
}

/* The release, and the commit the tag points at. Offline both come from the caller, which is how the
 * gate table drives the refusals without a network. */
let release;
let tagCommit = commit;
if (offlineRelease) {
  try {
    release = JSON.parse(readFileSync(String(offlineRelease), 'utf8'));
  } catch (cause) {
    refuse(`the release file could not be read (${cause.message})`, 2);
  }
} else {
  release = await api(`${endpoint}/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`);
}
if (!tagCommit) {
  const ref = await api(`${endpoint}/repos/${repository}/git/ref/tags/${encodeURIComponent(tag)}`);
  /* A tag is one of two shapes and they answer differently: a lightweight tag's ref points straight at
   * the commit, and an annotated tag's ref points at a tag object whose own `object.sha` is the commit.
   * Both arms of this used to be `ref.object.sha`, so the branch decided nothing - and every mute tag
   * since 0.10.29 is annotated, so the gate compared the manifests against a tag object's sha and would
   * have refused a correct release as stale. The two shapes are told apart by one more read, and the
   * test for each asserts which read was made. */
  tagCommit =
    ref.object.type === 'tag'
      ? (await api(`${endpoint}/repos/${repository}/git/tags/${ref.object.sha}`)).object.sha
      : ref.object.sha;
}
if (!release || !Array.isArray(release.assets)) refuse('the release carries no asset list', 2);

const assets = new Map(release.assets.map((asset) => [asset.name, asset]));

/* A manifest, from the release itself unless a directory was named. */
async function manifest(name) {
  if (assetsDir) {
    try {
      return JSON.parse(readFileSync(join(String(assetsDir), name), 'utf8'));
    } catch (cause) {
      refuse(`the manifest ${name} could not be read from ${assetsDir} (${cause.message})`, 2);
    }
  }
  const asset = assets.get(name);
  if (!asset)
    refuse(`the release has no ${name}, so there is nothing to check that platform against`);
  const response = await fetch(asset.browser_download_url, {
    headers: {
      'user-agent': 'mute-promote-release',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) refuse(`${name} answered HTTP ${response.status}`, 2);
  return response.json();
}

const problems = [];
const lines = [];
const check = (ok, sentence) => {
  lines.push(`${ok ? 'ok  ' : 'NO  '} ${sentence}`);
  if (!ok) problems.push(sentence);
};

/* The packaged build has to be green on the commit being released, and the run and its artifact are
 * named. A release whose installer nobody built is the same defect as a release whose assets came
 * from another commit: it looks complete and it is not this code. */
const WORKFLOW = 'windows-build.yml';
const ARTIFACT = 'windows-installer';
const VOICE_ARTIFACT = 'windows-first-run-voice';
let runs;
if (runsFile) {
  try {
    runs = JSON.parse(readFileSync(String(runsFile), 'utf8'));
  } catch (cause) {
    refuse(`the workflow runs could not be read (${cause.message})`, 2);
  }
} else {
  runs = await api(
    `${endpoint}/repos/${repository}/actions/workflows/${WORKFLOW}/runs?head_sha=${tagCommit}&per_page=100`,
  );
}
const onCommit = (runs?.workflow_runs ?? []).filter((run) => run.head_sha === tagCommit);
const green = onCommit.filter((run) => run.status === 'completed' && run.conclusion === 'success');
check(onCommit.length > 0, `a packaged Windows build ran on ${tagCommit}`);
check(
  green.length > 0,
  onCommit.length
    ? `one of them concluded success (${onCommit.map((run) => `${run.id}: ${run.conclusion ?? run.status}`).join(', ')})`
    : 'so there is no build of this commit to promote',
);

if (green.length) {
  /* The runs API answers newest first. A tag push runs the open walk, and the voice evidence can only
   * come from a dispatch on the same commit, so the run that kept it is the newest, not the oldest.
   * Reading `at(-1)` inspected the one run that by definition cannot carry it, and refused a release
   * whose evidence was already there. Every green run is read, newest first, and the answer names the
   * run that kept the artifact. */
  /* Say the order rather than inherit it: newest first by creation time, so a run added to the list
   * later can never be read as older than one already in it. */
  const candidates = [...green].sort(
    (a, b) => Date.parse(b.created_at ?? 0) - Date.parse(a.created_at ?? 0),
  );
  const artifactsFor = async (run, index) => {
    const file =
      artifactsFiles[index] ?? (artifactsFiles.length === 1 ? artifactsFiles[0] : undefined);
    if (file) {
      try {
        return JSON.parse(readFileSync(String(file), 'utf8'));
      } catch (cause) {
        refuse(`the run's artifacts could not be read (${cause.message})`, 2);
      }
    }
    return api(`${endpoint}/repos/${repository}/actions/runs/${run.id}/artifacts`);
  };
  const read = [];
  for (const [index, run] of candidates.entries()) {
    read.push({ run, artifacts: await artifactsFor(run, index) });
  }
  const installerRun = read.find((entry) =>
    (entry.artifacts?.artifacts ?? []).some((artifact) => artifact.name === ARTIFACT),
  );
  const kept = (installerRun?.artifacts?.artifacts ?? []).find(
    (artifact) => artifact.name === ARTIFACT,
  );
  check(
    Boolean(kept),
    kept
      ? `run ${installerRun.run.id} kept ${ARTIFACT} (${kept.size_in_bytes} bytes)`
      : `no green run on this commit kept ${ARTIFACT}, so there is nothing to point a download at`,
  );

  /* A green build is not the same as a proven one. A tag build always runs the open walk, which stops
   * at the composer; the packaged app can reach that and still die preparing its computer, and on
   * 2027-01-02 every voice dispatch in the repository's history did exactly that. So the release has
   * to show a green run that kept the voice evidence, and only a dispatch produces one. */
  const voiceRun = read.find((entry) =>
    (entry.artifacts?.artifacts ?? []).some((artifact) => artifact.name === VOICE_ARTIFACT),
  );
  const heard = (voiceRun?.artifacts?.artifacts ?? []).find(
    (artifact) => artifact.name === VOICE_ARTIFACT,
  );
  check(
    Boolean(heard),
    heard
      ? `run ${voiceRun.run.id} kept ${VOICE_ARTIFACT} (${heard.size_in_bytes} bytes), so a packaged voice walk passed on this commit`
      : `no green run on this commit kept ${VOICE_ARTIFACT}, so nothing here proves the packaged app can dictate. Dispatch windows-build on this commit with no inputs: voice is the default, and a tag build only ever runs the open walk`,
  );
}

/* One small asset's bytes, from the release itself unless a directory was named. Only used for the
 * checksum files, which are a few hundred bytes; nothing here downloads a package. */
async function assetText(name) {
  const asset = assets.get(name);
  if (!asset) return null;
  if (assetsDir) {
    try {
      return readFileSync(join(String(assetsDir), name), 'utf8');
    } catch {
      return null;
    }
  }
  const response = await fetch(asset.browser_download_url, {
    headers: {
      'user-agent': 'mute-promote-release',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) refuse(`${name} answered HTTP ${response.status}`, 2);
  return response.text();
}

const windows = await manifest('release-win32-x64.json');
const runtime = await manifest('runtime-release.json');
const linux = await manifest('release-linux-x64.json');

/* Stale: the manifests say which commit built them. A release whose assets came from an earlier tag
 * is internally consistent and current in nothing, which is exactly how 0.10.31 shipped. */
check(
  windows.source === tagCommit,
  `the windows manifest was built from the tag commit (${tagCommit})`,
);
check(
  linux.source === tagCommit,
  `the linux manifest was built from the tag commit (${tagCommit})`,
);

/* Incomplete: every file a manifest names, with the size and digest it names.
 *
 * The pack the manifest names is the *joined* file, and a release that carries it split never uploads
 * that name at all - the parts below are its bytes. Asking for it as an asset refused a complete
 * release on the first run of this script, which is the same trap the preflight hit: the manifest is
 * a description of the installed file, not a list of asset names. */
const installer = assets.get(windows.installer.file);
if (!installer) check(false, `the installer ${windows.installer.file} is not on the release`);
else {
  check(
    installer.size === windows.installer.bytes,
    `the installer ${windows.installer.file} is ${installer.size} bytes, the manifest says ${windows.installer.bytes}`,
  );
  if (installer.digest)
    check(
      installer.digest === `sha256:${windows.installer.sha256}`,
      `the installer ${windows.installer.file} digest matches the manifest`,
    );
}

/* The runtime travels split, so the parts are what a person downloads. A release that carries the
 * pack whole instead must have it as an asset under the name the manifest gives. */
const parts = runtime.parts ?? [];
const windowsParts = parts.reduce((sum, part) => sum + part.bytes, 0);
check(parts.length > 0, `the windows runtime ships in ${parts.length} part(s)`);
check(
  windowsParts === runtime.archive.bytes,
  `the windows parts are ${windowsParts} bytes and the pack is ${runtime.archive.bytes}`,
);
if (!parts.length) {
  const pack = assets.get(windows.runtime.file);
  check(Boolean(pack), `the windows pack ${windows.runtime.file} is on the release`);
  if (pack) {
    check(
      pack.size === windows.runtime.bytes,
      `the windows pack is ${pack.size} bytes, the manifest says ${windows.runtime.bytes}`,
    );
    if (pack.digest)
      check(
        pack.digest === `sha256:${windows.runtime.sha256}`,
        'the windows pack digest matches the manifest',
      );
  }
}
for (const part of parts) {
  const asset = assets.get(part.path);
  if (!asset) {
    check(false, `the windows part ${part.path} is not on the release`);
    continue;
  }
  check(
    asset.size === part.bytes,
    `the windows part ${part.path} is ${asset.size} bytes, the manifest says ${part.bytes}`,
  );
}

/* Linux has no parts in its manifest: the build cuts the archive and the workflow names the files. */
const linuxParts = [...assets.values()].filter((asset) =>
  /^mute-linux-x64\.tar\.gz\.part\d+$/.test(asset.name),
);
const linuxBytes = linuxParts.reduce((sum, asset) => sum + asset.size, 0);
check(linuxParts.length > 0, `the linux archive ships in ${linuxParts.length} part(s)`);
check(
  linuxBytes === linux.archive.bytes,
  `the linux parts are ${linuxBytes} bytes and the archive is ${linux.archive.bytes}`,
);
/* The checksum file is the thing a person runs `sha256sum -c` against, and this asked only whether
 * it existed. A file that is present and wrong is worse than a missing one: the download is right,
 * the person's check fails, and the conclusion they draw is that the download is corrupt. So every
 * line is read and its digest has to be the digest GitHub reports for that asset. A line naming a
 * file that is not an asset is allowed only for the joined pack the manifest describes as split -
 * the digest a person gets after concatenating the parts, which is the one number the release cannot
 * otherwise give them. */
const described = new Set([
  windows.installer.file,
  runtime.archive.file,
  linux.archive.file,
  ...(runtime.parts ?? []).map((part) => part.path),
  ...linuxParts.map((part) => part.name),
]);

async function checksums(name, required) {
  const body = await assetText(name);
  if (body === null) {
    check(false, `${name} is not on the release`);
    return;
  }
  const seen = new Map();
  const malformed = [];
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line);
    if (!match) {
      malformed.push(line);
      continue;
    }
    seen.set(match[2].trim(), match[1]);
  }
  check(
    malformed.length === 0,
    malformed.length
      ? `${name} has ${malformed.length} line(s) that are not a sha256 and a file name, e.g. "${malformed[0]}"`
      : `${name} is a list of sha256 digests and file names`,
  );

  const wrong = [];
  const unknown = [];
  for (const [file, digest] of seen) {
    const asset = assets.get(file);
    if (!asset) {
      if (!described.has(file)) unknown.push(file);
      continue;
    }
    const reported = String(asset.digest ?? '').replace(/^sha256:/, '');
    if (reported && reported !== digest) wrong.push(`${file} (the file is ${reported})`);
  }
  check(
    unknown.length === 0,
    unknown.length
      ? `${name} names ${unknown.join(', ')}, which is not on the release and not a file the manifests describe`
      : `${name} names only files this release accounts for`,
  );
  check(
    wrong.length === 0,
    wrong.length
      ? `${name} has a digest that is not the file's: ${wrong.join('; ')}`
      : `${name}'s digests are the files' digests`,
  );
  /* Each file has one line that must be there: the thing that platform's reader downloads first. */
  const line = seen.get(required.file);
  check(
    line === required.sha256,
    line === required.sha256
      ? `${name} carries the manifest digest for ${required.file}`
      : `${name} carries ${line ?? 'no'} line for ${required.file}, and the manifest says ${required.sha256}`,
  );
}

await checksums('SHA256SUMS-win32-x64', {
  file: windows.installer.file,
  sha256: windows.installer.sha256,
});
await checksums('SHA256SUMS-linux-x64', {
  file: linux.archive.file,
  sha256: linux.archive.sha256,
});

for (const line of lines) console.log(line);
if (problems.length) {
  console.error(
    `\nREFUSED: ${release.tag_name ?? tag} must not be promoted. ${problems.length} thing(s) wrong: ${problems.join('; ')}.`,
  );
  process.exit(1);
}

const request = { prerelease: false, make_latest: true };
if (!apply) {
  console.log(
    `\nPROMOTE: ${release.tag_name ?? tag} may be latest. Would PATCH release ${release.id} with ${JSON.stringify(request)}.`,
  );
  process.exit(0);
}
await api(`${endpoint}/repos/${repository}/releases/${release.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(request),
});
console.log(
  `\nPROMOTED: release ${release.id} (${release.tag_name ?? tag}) is now latest, after checking ${lines.length} facts.`,
);

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const MUTE_UPDATE_REPOSITORY = 'Ansygroup/mute';
const defaultRepository = MUTE_UPDATE_REPOSITORY;
export const MUTE_UPDATE_DOWNLOAD_URL =
  'https://github.com/Ansygroup/mute/releases/latest';
const muteTagPattern = /^mute-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// The only update channel is Ansygroup/mute with mute-vX.Y.Z tags. Anything naming the old
// project, its owner or its site is refused even if a bundle, an environment variable or a
// redirect asks for it: a configuration value must not be able to re-point the updater.
export function isForbiddenUpdateHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'n8n.io' || host.endsWith('.n8n.io') || host === 'n8n-io';
}

export function parseMuteReleaseTag(tag) {
  const match = muteTagPattern.exec(String(tag));
  if (!match) throw new Error(`The desktop update tag is invalid: ${JSON.stringify(tag)}.`);
  const version = `${match[1]}.${match[2]}.${match[3]}`;
  versionParts(version);
  return version;
}

export function muteReleaseTag(version) {
  versionParts(version);
  return `mute-v${version}`;
}

export function muteReleaseUrl(version) {
  return `https://github.com/${MUTE_UPDATE_REPOSITORY}/releases/tag/${muteReleaseTag(version)}`;
}

// What's new comes from the release manifest when it carries bounded notes, and always links to
// the pinned Ansygroup/mute release page. Notes are display text only: they are length-bounded
// here and rendered as text by the caller, never as markup or an address to fetch.
export function whatsNew(manifest, version) {
  const raw = [manifest?.notes, manifest?.highlights, manifest?.whatsNew].find(
    (value) => typeof value === 'string' && value.trim(),
  );
  return {
    version,
    tag: muteReleaseTag(version),
    url: muteReleaseUrl(version),
    ...(raw ? { notes: raw.trim().slice(0, 4000) } : {}),
  };
}

// Rollback is a plan, not a silent downgrade: it names the exact previous Mute release the user
// can return to, on the same pinned channel, and nothing installs it without a user press.
export function rollbackPlan(currentVersion, candidateVersion) {
  versionParts(currentVersion);
  if (candidateVersion !== undefined) versionParts(candidateVersion);
  return {
    version: currentVersion,
    tag: muteReleaseTag(currentVersion),
    url: muteReleaseUrl(currentVersion),
    ...(candidateVersion ? { fromVersion: candidateVersion } : {}),
  };
}

function candidateMeta(manifest, version, currentVersion) {
  return {
    tag: muteReleaseTag(version),
    whatsNew: whatsNew(manifest, version),
    rollback: rollbackPlan(currentVersion, version),
  };
}

// One digest gate for every package, downloaded or already on disk: the byte count and the
// SHA-256 must both match the manifest entry exactly, or the package is refused whole.
export function verifyPackageDigest(entry, actual) {
  if (
    !entry ||
    !hash.test(entry.sha256 || '') ||
    !Number.isSafeInteger(entry.bytes) ||
    entry.bytes < 1
  )
    throw new Error('The desktop update files do not match their metadata.');
  if (!actual || actual.bytes !== entry.bytes)
    throw new Error('The desktop update package size does not match.');
  if (actual.sha256 !== entry.sha256)
    throw new Error('The desktop update package digest does not match.');
  return true;
}

// An offline package is the same manifest the release publishes, read from a local file the user
// picked, plus the package bytes beside it. It is accepted only for the pinned channel shape:
// a mute-v tag, a newer version, this platform, and a file entry whose size and SHA-256 the
// caller verifies against the local bytes with verifyPackageDigest before anything installs.
// No address in the manifest is fetched: an offline candidate carries no download URL.
// An offline manifest is a local file, so no address inside it is ever
// fetched -- and any address naming another channel is treated as hostile,
// not ignored: a manifest that points at the old project (nod-v tags,
// n8n.io / n8n-io hosts, a foreign repository) is refused whole. The only
// URL tolerated is this release's own pinned Ansygroup/mute page.
function rejectForeignOfflineReferences(value, version) {
  if (typeof value === 'string') {
    if (/nod-v\d/i.test(value) || /n8n\.io/i.test(value) || /n8n-io/i.test(value))
      throw new Error('The offline update package names a foreign update channel.');
    if (/^https?:\/\//i.test(value) && value !== muteReleaseUrl(version))
      throw new Error('The offline update package names a foreign update channel.');
    return;
  }
  if (Array.isArray(value)) return value.forEach((entry) => rejectForeignOfflineReferences(entry, version));
  if (value && typeof value === 'object')
    for (const entry of Object.values(value)) rejectForeignOfflineReferences(entry, version);
}

export function offlineUpdateCandidate(manifest, { currentVersion, platform, file } = {}) {
  versionParts(currentVersion);
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('The offline update package is invalid.');
  if (manifest.repository !== undefined && manifest.repository !== MUTE_UPDATE_REPOSITORY)
    throw new Error('The offline update package names a foreign update channel.');
  const version = parseMuteReleaseTag(manifest.tag ?? muteReleaseTag(manifest.version));
  if (manifest.version !== version)
    throw new Error('The offline update package is invalid.');
  rejectForeignOfflineReferences(manifest, version);
  if (compareVersions(version, currentVersion) <= 0)
    throw new Error('The offline update is not newer than this app.');
  if (manifest.platform !== platform || !sourceHash.test(manifest.source || ''))
    throw new Error('The offline update package is incompatible.');
  const entry = [manifest.installer, manifest.update, manifest.rpm].find(
    (value) => value && (!file || value.file === file),
  );
  if (
    !entry ||
    typeof entry.file !== 'string' ||
    /[\\/]/.test(entry.file) ||
    /^nod[-_.]/i.test(entry.file) ||
    !/^mute[-_.]/i.test(entry.file)
  )
    throw new Error('The offline update package is incompatible.');
  verifyPackageDigest(entry, { bytes: entry.bytes, sha256: entry.sha256 });
  return {
    version,
    source: manifest.source,
    offline: true,
    package: { file: entry.file, bytes: entry.bytes, sha256: entry.sha256 },
    ...candidateMeta(manifest, version, currentVersion),
  };
}
const hash = /^[a-f0-9]{64}$/;
const sourceHash = /^[a-f0-9]{40}$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// How a Windows installer proves it is the file the release published. `artifact-signing` means a
// publisher certificate the updater checks; `unsigned` means there is none to check, and integrity
// rests on the sha256 and size in the manifest, which arrived over TLS from the release in the
// pinned repository. Both are named, so a manifest that says neither is refused instead of
// falling through to a check that can never pass.
const signingModes = ['unsigned', 'artifact-signing'];
const signingMode = (value) => signingModes.includes(value);

function versionParts(value) {
  // The value itself goes in the message: a check that fails without saying what it rejected
  // Costs a run to find out, which is what "The desktop update version is invalid" did.
  if (typeof value !== 'string' || !versionPattern.test(value))
    throw new Error(`The desktop update version is invalid: ${JSON.stringify(value)}.`);
  const parts = value.split('.').map(Number);
  if (parts.some((part) => !Number.isSafeInteger(part)))
    throw new Error(`The desktop update version is invalid: ${JSON.stringify(value)}.`);
  return parts;
}

// Our releases are tagged `mute-v0.10.13`, and the version is what follows the `-v`. Stripping a
// Fixed number of characters left the `v` in place, so every check refused the version it had just
// Read: "The desktop update version is invalid: \"v0.10.13\"", twice a minute, on every launch.
function tagVersion(tag) {
  return parseMuteReleaseTag(tag);
}

function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return Math.sign(a[i] - b[i]);
  return 0;
}

export const compareMuteVersions = compareVersions;

function https(value) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    isForbiddenUpdateHost(url.hostname)
  )
    throw new Error('The desktop update address is invalid.');
  return url.href;
}

function asset(release, name) {
  const matches = release.assets?.filter((entry) => entry.name === name) || [];
  const found = matches[0];
  if (
    matches.length !== 1 ||
    !Number.isSafeInteger(found.id) ||
    found.id < 1 ||
    !Number.isSafeInteger(found.size) ||
    found.size < 1 ||
    found.state !== 'uploaded'
  )
    throw new Error('The desktop release is incomplete.');
  return found;
}

function published(release, tag) {
  if (
    !release ||
    release.draft !== false ||
    release.tag_name !== tag ||
    !Number.isSafeInteger(release.id) ||
    release.id < 1 ||
    !Array.isArray(release.assets) ||
    release.assets.length > 30
  )
    throw new Error('The desktop release is unavailable.');
  return release;
}

async function json(url, request, signal, accept = 'application/json') {
  let address = https(url);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await request(address, {
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(30_000)]),
      headers: { accept },
      redirect: 'manual',
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      address = https(new URL(response.headers.get('location') || '', address).href);
      await response.body?.cancel();
      continue;
    }
    if (!response.ok)
      throw new Error(`The desktop update request failed (HTTP ${response.status}).`);
    if (!response.body) throw new Error('The desktop update response is empty.');
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 2 * 1024 * 1024) throw new Error('The desktop update response is too large.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  throw new Error('The desktop update address redirected too many times.');
}

async function githubReleaseTag(repository, name, request, signal) {
  const alias = `https://github.com/${repository}/releases/latest/download/${name}`;
  const response = await request(alias, {
    signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(30_000)]),
    redirect: 'manual',
  });
  await response.body?.cancel();
  // A repository with no release yet answers 404 here. That is not a failure the owner should see:
  // It means there is no update, which is the honest state until this project publishes one.
  if (response.status === 404) return undefined;
  if (response.status >= 400)
    throw new Error(`The desktop update request failed (HTTP ${response.status}).`);
  const target = new URL(response.headers.get('location') || '', alias);
  const prefix = `/${repository}/releases/download/`;
  const path = target.pathname.slice(prefix.length);
  const slash = path.indexOf('/');
  const tag = path.slice(0, slash);
  if (
    response.status !== 302 ||
    target.origin !== 'https://github.com' ||
    !target.pathname.startsWith(prefix) ||
    target.search ||
    target.hash ||
    slash < 1 ||
    path.slice(slash + 1) !== name ||
    !/^mute-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)
  )
    throw new Error('The latest desktop release is invalid.');
  versionParts(tagVersion(tag));
  return tag;
}

/**
 * A bundle may only name an update address on the host this build is configured to trust.
 *
 * The app reads `muteBuild.updateSourceUrl` from its own bundle, and an installer can write that
 * Field: the upstream installers set it to n8n's webhook. Honouring whatever the bundle says lets
 * An installer point the updater at someone else's releases, so the address is accepted only when
 * It is https and its host matches MUTE_RELEASE_BASE, which is unset today and therefore trusts
 * Nothing.
 */
export function trustedUpdateSource(value, configured = process.env.MUTE_RELEASE_BASE?.trim()) {
  if (!value || !configured) return undefined;
  try {
    const candidate = new URL(value);
    const trusted = new URL(configured);
    if (
      candidate.protocol !== 'https:' ||
      candidate.username ||
      candidate.password ||
      candidate.search ||
      candidate.hash ||
      isForbiddenUpdateHost(candidate.hostname) ||
      isForbiddenUpdateHost(trusted.hostname) ||
      candidate.host !== trusted.host
    )
      return undefined;
    return candidate.href;
  } catch {
    return undefined;
  }
}

export function createUpdateSource({
  sourceUrl,
  repository = defaultRepository,
  os = process.platform === 'win32' ? 'win32' : 'darwin',
  arch = process.platform === 'darwin' ? process.arch : 'arm64',
  packaging = 'flatpak',
  fetch: request = fetch,
} = {}) {
  if (repository !== MUTE_UPDATE_REPOSITORY)
    throw new Error('The desktop update repository is invalid.');
  if (sourceUrl && isForbiddenUpdateHost(new URL(https(sourceUrl)).hostname))
    throw new Error('The desktop update address is invalid.');
  if (os === 'darwin' && !['arm64', 'x64'].includes(arch))
    throw new Error('Unsupported Mac update architecture.');
  if (!['darwin', 'linux', 'win32'].includes(os))
    throw new Error('Unsupported desktop update platform.');
  if (os === 'linux' && sourceUrl) throw new Error('Linux updates use the public GitHub release.');
  const platform = { linux: 'linux-x64', win32: 'win32-x64' }[os] ?? `darwin-${arch}`;
  const metadataName = (name) => (arch === 'arm64' ? `${name}.json` : `${name}-darwin-x64.json`);
  const direct = (tag, name) =>
    `https://github.com/${repository}/releases/download/${tag}/${encodeURIComponent(name)}`;
  if (!sourceUrl) {
    const latestManifest = async (name, currentVersion, signal) => {
      versionParts(currentVersion);
      const tag = await githubReleaseTag(repository, name, request, signal);
      if (!tag) return undefined;
      const version = tagVersion(tag);
      if (compareVersions(version, currentVersion) <= 0) return undefined;
      return {
        tag,
        version,
        manifest: await json(direct(tag, name), request, signal, 'application/octet-stream'),
      };
    };
    if (os === 'linux') {
      const rpm = packaging === 'rpm';
      return {
        async latest(currentVersion, signal) {
          const found = await latestManifest(
            rpm ? 'release-linux-x64-rpm.json' : 'release-linux-x64.json',
            currentVersion,
            signal,
          );
          if (!found) return undefined;
          const { version, manifest } = found;
          if (
            manifest.version !== version ||
            manifest.platform !== (rpm ? 'linux-x64-rpm' : platform) ||
            !sourceHash.test(manifest.source) ||
            (rpm
              ? manifest.rpm?.file !== 'nod-linux-x64.rpm' ||
                !hash.test(manifest.rpm.sha256) ||
                !Number.isSafeInteger(manifest.rpm.bytes) ||
                manifest.rpm.bytes < 1
              : !hash.test(manifest.commit))
          )
            throw new Error('The desktop update metadata is incompatible.');
          const meta = candidateMeta(manifest, version, currentVersion);
          return rpm
            ? { version, source: manifest.source, ...meta }
            : { version, source: manifest.source, commit: manifest.commit, ...meta };
        },
      };
    }
    if (os === 'win32')
      return {
        async runtimeDownloadUrl(runtime) {
          if (
            !/^mute-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(runtime?.releaseTag) ||
            !hash.test(runtime.guest?.sha256) ||
            !Number.isSafeInteger(runtime.guest.bytes) ||
            runtime.guest.bytes < 1
          )
            throw new Error('The desktop runtime metadata is incompatible.');
          return direct(runtime.releaseTag, 'mute-Runtime-win32-x64.tar.gz');
        },
        async latest(currentVersion, signal) {
          const found = await latestManifest('release-win32-x64.json', currentVersion, signal);
          if (!found) return undefined;
          const { tag, version, manifest } = found;
          if (
            manifest.version !== version ||
            manifest.platform !== platform ||
            !sourceHash.test(manifest.source) ||
            !signingMode(manifest.signing?.mode) ||
            manifest.installer?.file !== 'mute-Setup-x64.exe' ||
            manifest.runtime?.file !== 'mute-Runtime-win32-x64.tar.gz'
          )
            throw new Error('The desktop update metadata is incompatible.');
          const files = {};
          for (const key of ['installer', 'runtime']) {
            const entry = manifest[key];
            if (!hash.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1)
              throw new Error('The desktop update files do not match their metadata.');
            files[key] = { ...entry, url: direct(tag, entry.file) };
          }
          return {
            version,
            source: manifest.source,
            signing: manifest.signing.mode,
            ...files,
            ...candidateMeta(manifest, version, currentVersion),
          };
        },
      };
    const runtimeDownloadUrl = async (runtime) => {
      if (
        ![runtime?.fingerprint, runtime?.id, runtime?.archive?.sha256].every(
          (value) => typeof value === 'string' && hash.test(value),
        ) ||
        runtime.archive.file !== `mute-Runtime-${platform}-${runtime.id.slice(0, 12)}.tar.gz` ||
        !Number.isSafeInteger(runtime.archive.bytes) ||
        runtime.archive.bytes < 1 ||
        runtime.platform !== platform ||
        !/^mute-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(runtime.releaseTag)
      )
        throw new Error('The desktop runtime metadata is incompatible.');
      return direct(runtime.releaseTag, runtime.archive.file);
    };
    return {
      runtimeDownloadUrl,
      async latest(currentVersion, signal) {
        const found = await latestManifest(metadataName('release'), currentVersion, signal);
        if (!found) return undefined;
        const { tag, version, manifest } = found;
        if (
          manifest.version !== version ||
          manifest.platform !== platform ||
          !sourceHash.test(manifest.source) ||
          !['self-signed', 'developer-id'].includes(manifest.signing?.mode) ||
          !hash.test(manifest.runtime?.fingerprint) ||
          !hash.test(manifest.runtime?.id) ||
          manifest.update?.file !== `mute-${arch}.zip` ||
          !hash.test(manifest.update.sha256) ||
          !Number.isSafeInteger(manifest.update.bytes) ||
          manifest.update.bytes < 1
        )
          throw new Error('The desktop update metadata is incompatible.');
        const runtime = await json(
          direct(tag, metadataName('runtime-release')),
          request,
          signal,
          'application/octet-stream',
        );
        if (
          runtime.id !== manifest.runtime.id ||
          runtime.fingerprint !== manifest.runtime.fingerprint ||
          runtime.archive?.file !== manifest.runtime.archive?.file ||
          runtime.archive?.bytes !== manifest.runtime.archive?.bytes ||
          runtime.archive?.sha256 !== manifest.runtime.archive?.sha256
        )
          throw new Error('The desktop update runtime does not match.');
        const downloadUrl = await runtimeDownloadUrl(runtime);
        const feed = await json(
          direct(tag, metadataName('update')),
          request,
          signal,
          'application/octet-stream',
        );
        if (
          feed.url !== direct(tag, manifest.update.file) ||
          feed.name !== `Mute ${version}`
        )
          throw new Error('The desktop update feed does not match.');
        return {
          version,
          source: manifest.source,
          runtime,
          downloadUrl,
          feedUrl: direct(tag, metadataName('update')),
          ...candidateMeta(manifest, version, currentVersion),
        };
      },
    };
  }
  const base = https(sourceUrl).replace(/\/$/, '');
  if (/[?#]/.test(base)) throw new Error('The desktop update source is invalid.');
  const releasePath = (id) => `${base}/releases/${id}`;
  const assetUrl = (release, item) =>
    `${releasePath(release.id)}/assets/${item.id}/${encodeURIComponent(item.name)}`;
  const getAsset = (release, name, signal) =>
    json(assetUrl(release, asset(release, name)), request, signal, 'application/octet-stream');
  const releaseAssetUrl = async (tag, { file, bytes, sha256 }, signal) => {
    const release = published(await json(`${base}/tags/${tag}`, request, signal), tag);
    const archive = asset(release, file);
    if (archive.size !== bytes)
      throw new Error('The desktop update runtime archive size does not match.');
    if (archive.digest !== `sha256:${sha256}`)
      throw new Error('The desktop update runtime archive digest does not match.');
    return assetUrl(release, archive);
  };
  const runtimeDownloadUrl = async (runtime, signal) => {
    if (
      ![runtime?.fingerprint, runtime?.id, runtime?.archive?.sha256].every(
        (value) => typeof value === 'string' && hash.test(value),
      ) ||
      runtime.archive.file !== `mute-Runtime-${platform}-${runtime.id.slice(0, 12)}.tar.gz` ||
      !Number.isSafeInteger(runtime.archive.bytes) ||
      runtime.archive.bytes < 1
    )
      throw new Error('The desktop runtime metadata is incompatible.');
    if (
      runtime.platform !== platform ||
      !/^mute-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(runtime.releaseTag)
    )
      throw new Error('The desktop runtime target is incompatible.');
    return releaseAssetUrl(runtime.releaseTag, runtime.archive, signal);
  };
  const newest = async (currentVersion, signal, resolve) => {
    versionParts(currentVersion);
    const releases = await json(`${base}/releases`, request, signal);
    if (!Array.isArray(releases) || releases.length > 500)
      throw new Error('The desktop release list is invalid.');
    const newer = releases
      .filter(
        (release) =>
          release?.draft === false &&
          /^mute-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(release.tag_name) &&
          compareVersions(tagVersion(release.tag_name), currentVersion) > 0,
      )
      .sort((a, b) => compareVersions(tagVersion(b.tag_name), tagVersion(a.tag_name)));
    let failure;
    for (const listed of newer.slice(0, 3)) {
      try {
        if (!Number.isSafeInteger(listed.id) || listed.id < 1)
          throw new Error('The desktop release identity is invalid.');
        const release = published(
          await json(releasePath(listed.id), request, signal),
          listed.tag_name,
        );
        if (release.id !== listed.id) throw new Error('The desktop release identity changed.');
        return await resolve(release, currentVersion);
      } catch (error) {
        signal?.throwIfAborted();
        failure ??= error;
      }
    }
    if (failure) throw failure;
    return undefined;
  };
  if (os === 'win32')
    return {
      async runtimeDownloadUrl(runtime, signal) {
        if (
          !/^mute-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(runtime?.releaseTag) ||
          !hash.test(runtime.guest?.sha256) ||
          !Number.isSafeInteger(runtime.guest.bytes) ||
          runtime.guest.bytes < 1
        )
          throw new Error('The desktop runtime metadata is incompatible.');
        return releaseAssetUrl(
          runtime.releaseTag,
          { ...runtime.guest, file: 'mute-Runtime-win32-x64.tar.gz' },
          signal,
        );
      },
      latest: (currentVersion, signal) =>
        newest(currentVersion, signal, async (release, current) => {
          const version = tagVersion(release.tag_name);
          const manifest = await getAsset(release, 'release-win32-x64.json', signal);
          if (
            manifest.version !== version ||
            manifest.platform !== platform ||
            !sourceHash.test(manifest.source) ||
            !signingMode(manifest.signing?.mode) ||
            manifest.installer?.file !== 'mute-Setup-x64.exe' ||
            manifest.runtime?.file !== 'mute-Runtime-win32-x64.tar.gz'
          )
            throw new Error('The desktop update metadata is incompatible.');
          const files = {};
          for (const key of ['installer', 'runtime']) {
            const entry = manifest[key];
            const item = asset(release, entry.file);
            if (
              !hash.test(entry.sha256) ||
              item.size !== entry.bytes ||
              item.digest !== `sha256:${entry.sha256}`
            )
              throw new Error('The desktop update files do not match their metadata.');
            files[key] = {
              file: entry.file,
              bytes: entry.bytes,
              sha256: entry.sha256,
              url: assetUrl(release, item),
            };
          }
          return {
            version,
            source: manifest.source,
            signing: manifest.signing.mode,
            ...files,
            ...candidateMeta(manifest, version, currentVersion),
          };
        }),
    };
  return {
    runtimeDownloadUrl,
    latest: (currentVersion, signal) =>
      newest(currentVersion, signal, async (release) => {
        const manifest = await getAsset(release, metadataName('release'), signal);
        const version = tagVersion(release.tag_name);
        if (
          manifest.version !== version ||
          manifest.platform !== platform ||
          !sourceHash.test(manifest.source) ||
          !['self-signed', 'developer-id'].includes(manifest.signing?.mode) ||
          !hash.test(manifest.runtime?.fingerprint) ||
          !hash.test(manifest.runtime?.id) ||
          manifest.update?.file !== `mute-${arch}.zip` ||
          !hash.test(manifest.update.sha256)
        )
          throw new Error('The desktop update metadata is incompatible.');
        const zip = asset(release, manifest.update.file);
        if (zip.size !== manifest.update.bytes)
          throw new Error('The desktop update archive size does not match.');
        if (zip.digest !== `sha256:${manifest.update.sha256}`)
          throw new Error('The desktop update archive digest does not match.');
        const runtime = await getAsset(release, metadataName('runtime-release'), signal);
        if (
          runtime.id !== manifest.runtime.id ||
          runtime.fingerprint !== manifest.runtime.fingerprint ||
          runtime.archive?.file !== manifest.runtime.archive?.file ||
          runtime.archive?.bytes !== manifest.runtime.archive?.bytes ||
          runtime.archive?.sha256 !== manifest.runtime.archive?.sha256
        )
          throw new Error('The desktop update runtime does not match.');
        const downloadUrl = await runtimeDownloadUrl(runtime, signal);
        const feedUrl = `${releasePath(release.id)}/feed/${zip.id}?version=${currentVersion}&platform=${platform}`;
        return {
          version,
          source: manifest.source,
          runtime,
          downloadUrl,
          feedUrl,
          ...candidateMeta(manifest, version, current),
        };
      }),
  };
}

export function createDesktopUpdater({
  source,
  currentVersion,
  native,
  prepareRuntime,
  restart,
  onStatus = () => {},
  downloadTimeout = 30 * 60 * 1000,
}) {
  let checking;
  let restarting;
  let ready;
  let disposed = false;
  const controller = new AbortController();
  const ignoreError = () => {};
  native?.on('error', ignoreError);
  return {
    get ready() {
      return ready;
    },
    get rollback() {
      return ready?.rollback ?? rollbackPlan(currentVersion);
    },
    check() {
      if (disposed) return Promise.reject(new Error('Mute is closing.'));
      if (restarting) return Promise.reject(new Error('Mute is restarting.'));
      if (checking) return checking;
      checking = (async () => {
        onStatus('checking');
        const candidate = await source.latest(currentVersion, controller.signal);
        if (!candidate) return ready;
        if (compareVersions(candidate.version, currentVersion) <= 0)
          throw new Error('The desktop update is not newer than this app.');
        if (candidate.tag !== undefined && candidate.tag !== muteReleaseTag(candidate.version))
          throw new Error('The desktop update tag is invalid.');
        if (ready && compareVersions(candidate.version, ready.version) <= 0) return ready;
        if (!native) ready = undefined;
        onStatus('preparing');
        await prepareRuntime(candidate, controller.signal, onStatus);
        controller.signal.throwIfAborted();
        ready = undefined;
        onStatus('downloading');
        if (native)
          await new Promise((resolve, reject) => {
            const finish = (error) => {
              native.removeListener('error', failed);
              native.removeListener('update-downloaded', downloaded);
              native.removeListener('update-not-available', unavailable);
              controller.signal.removeEventListener('abort', aborted);
              clearTimeout(timeout);
              error ? reject(error) : resolve();
            };
            const failed = (error) => finish(error);
            const downloaded = (_event, _notes, name) =>
              finish(
                name === `Mute ${candidate.version}`
                  ? undefined
                  : new Error('The downloaded update does not match the selected version.'),
              );
            const unavailable = () =>
              finish(new Error('The selected desktop update is unavailable.'));
            const aborted = () => finish(new Error('Mute is closing.'));
            const timeout = setTimeout(
              () => finish(new Error('The desktop update download timed out.')),
              downloadTimeout,
            );
            timeout.unref?.();
            native.once('error', failed);
            native.once('update-downloaded', downloaded);
            native.once('update-not-available', unavailable);
            controller.signal.addEventListener('abort', aborted, { once: true });
            try {
              native.setFeedURL({ url: https(candidate.feedUrl) });
              native.checkForUpdates();
            } catch (error) {
              finish(error);
            }
          });
        ready = candidate;
        return ready;
      })().finally(() => {
        checking = undefined;
        onStatus(ready ? 'ready' : 'idle');
      });
      return checking;
    },
    restart() {
      if (checking) return Promise.reject(new Error('A desktop update check is still running.'));
      if (!ready || disposed) return Promise.reject(new Error('No desktop update is ready.'));
      if (restarting) return restarting;
      restarting = restart(ready).finally(() => {
        restarting = undefined;
      });
      return restarting;
    },
    dispose() {
      disposed = true;
      controller.abort();
      return checking?.catch(() => {});
    },
  };
}

export function createNoticeUpdater({ source, currentVersion, command, onStatus = () => {} }) {
  const controller = new AbortController();
  let checking;
  let disposed = false;
  return {
    ready: undefined,
    check() {
      if (disposed) return Promise.reject(new Error('Mute is closing.'));
      if (!checking) onStatus('checking');
      checking ??= source
        .latest(currentVersion, controller.signal)
        .then((candidate) => candidate && { ...candidate, command })
        .finally(() => {
          checking = undefined;
          onStatus('idle');
        });
      return checking;
    },
    restart: () => Promise.reject(new Error(`Update Mute with your package manager: ${command}`)),
    dispose() {
      disposed = true;
      controller.abort();
      return checking?.catch(() => {});
    },
  };
}

export async function macInstallerRunning(label) {
  const { stdout } = await promisify(execFile)('/bin/launchctl', ['list', label], {
    timeout: 5_000,
  }).catch((error) => {
    if (error.code === 113) return { stdout: '' };
    throw error;
  });
  return /^\t"PID" = \d+;$/m.test(stdout);
}

export function startDesktopUpdateChecks({
  check,
  powerMonitor,
  defer = false,
  interval = 6 * 60 * 60 * 1000,
  retry = 60_000,
}) {
  let timer;
  let failures = 0;
  let pending = false;
  let resumePending = false;
  let stopped = false;
  let due = 0;
  const run = async () => {
    if (stopped || pending) return;
    pending = true;
    clearTimeout(timer);
    try {
      await check();
      failures = 0;
    } catch {
      failures++;
    } finally {
      pending = false;
      const delay = resumePending
        ? 0
        : failures
          ? Math.min(interval, 15 * 60_000, retry * 2 ** Math.min(failures - 1, 10))
          : interval;
      resumePending = false;
      due = Date.now() + delay;
      if (!stopped) {
        timer = setTimeout(run, delay);
        timer.unref?.();
      }
    }
  };
  const resume = () => {
    if (stopped || (!failures && Date.now() < due)) return;
    if (pending) resumePending = true;
    else void run();
  };
  powerMonitor.on('resume', resume);
  if (defer) {
    const delay = 15 * 60_000;
    due = Date.now() + delay;
    timer = setTimeout(run, delay);
    timer.unref?.();
  } else void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
    powerMonitor.removeListener('resume', resume);
  };
}

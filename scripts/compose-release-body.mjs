#!/usr/bin/env node
/*
 * The release page for a tag, written once, from both platforms' manifests.
 *
 * The defect it exists for: `windows-build.yml` and `linux-build.yml` each wrote a `release-body.md`
 * and each called `softprops/action-gh-release` for the same tag, so the page said whatever the last
 * job to finish said. A page that lists the Windows files and says nothing about the Linux pack - the
 * one that needs `/dev/kvm` and a key store before it will start - is not a partial page, it is a page
 * that is wrong about a release that is complete. Nothing in the tree would have stopped it.
 *
 * The second defect, in the same step: `windows-build.yml` printed two fixed paragraphs before the
 * generated entry, and one of them described the 16,000-character ceiling and the key store as new.
 * Both shipped in 0.10.33, so every release after it would have claimed them again. The rule that came
 * out of that is this file's shape: a release page carries the facts of the build it describes - the
 * files, their sizes, the commit - and the entry `scripts/release-notes.mjs` generated. Nothing that
 * has to be edited per release lives here.
 *
 * What it does not cover: it does not decide whether a release may be promoted (`check-release-
 * promotion.mjs` does, and checks the digests this script trusts), and it cannot see a platform whose
 * build never published a manifest. That case is a refusal, not a shorter page.
 *
 * Usage:
 *   node scripts/compose-release-body.mjs --tag mute-v0.10.34 --source <sha> \
 *     --release release.json --assets <dir> --notes release-notes.md [--out body.md] [--date YYYY-MM-DD]
 *   --release   the release as the API returns it, for the asset list (the Linux parts are not in its
 *               manifest: the build cuts the archive and the workflow names the files)
 *   --assets    a directory holding release-win32-x64.json, runtime-release.json and release-linux-x64.json
 *   --notes     the entry `scripts/release-notes.mjs` printed for this tag and this source
 * Exit 0 when the body was written, 1 when a fact in the inputs is wrong, 2 when an input could not be
 * read - which is a refusal to publish a page, not a shorter page.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};

const refuse = (message, code = 1) => {
  console.error(`REFUSED: ${message}`);
  process.exit(code);
};

const tag = flag('tag');
const source = flag('source');
if (!tag) refuse('no tag was given, so there is no version to write about', 2);
if (!source) refuse(`no source commit was given for ${tag}, so the page could name any build`, 2);
const version = tag.replace(/^mute-v/, '');
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
  refuse(
    `${tag} does not name a version (mute-vX.Y.Z), so the page would open with a version that is not one`,
    2,
  );

const read = (path, what) => {
  try {
    return readFileSync(path, 'utf8');
  } catch (cause) {
    refuse(`${what} could not be read at ${path} (${cause.message})`, 2);
  }
};
const json = (path, what) => {
  try {
    return JSON.parse(read(path, what));
  } catch (cause) {
    if (cause && cause.message && cause.message.startsWith('REFUSED')) throw cause;
    refuse(`${what} at ${path} is not JSON (${cause.message})`, 2);
  }
};

const releasePath = flag('release');
const assetsDir = flag('assets');
const notesPath = flag('notes');
if (!assetsDir) refuse('no --assets directory was given, so neither platform can be described', 2);
if (!releasePath) refuse('no --release file was given, so the Linux parts cannot be named', 2);
if (!notesPath) refuse('no --notes file was given, so the page would carry no entry', 2);

/* The release, for the asset list. It is the only place the Linux parts are named: its manifest
 * describes the joined archive, and the split happens in the workflow. */
const release = json(releasePath, 'the release');
if (!release || !Array.isArray(release.assets)) refuse('the release carries no asset list', 2);
const assets = new Map(release.assets.map((asset) => [asset.name, asset]));

/* One manifest per platform, each refused by name: a page that silently drops a platform is the
 * defect this file exists for, so a missing manifest is never a shorter page. */
const manifest = (platform, file, usable) => {
  const path = join(assetsDir, file);
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (cause) {
    if (cause && cause.code === 'ENOENT')
      refuse(
        `the ${platform} manifest ${file} is not there, so the page would describe the other platform's files and leave ${platform} unexplained. Publish it, or delete the release.`,
        2,
      );
    refuse(`the ${platform} manifest ${file} could not be read (${cause.message})`, 2);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    refuse(`the ${platform} manifest ${file} is not JSON (${cause.message})`, 2);
  }
  if (!usable(parsed))
    refuse(
      `the ${platform} manifest ${file} does not describe the files it has to, so the page would leave ${platform} unexplained`,
      2,
    );
  return parsed;
};

const windows = manifest(
  'Windows',
  'release-win32-x64.json',
  (value) => value.installer && value.runtime,
);
const runtime = manifest(
  'Windows',
  'runtime-release.json',
  (value) => value.archive && Array.isArray(value.parts),
);
const linux = manifest('Linux', 'release-linux-x64.json', (value) => value.archive);

/* Stale: a manifest says which commit built it, and a page that describes assets from another commit
 * is the 0.10.31 defect - everything internally consistent, nothing current. */
if (windows.source !== source)
  refuse(
    `the Windows manifest was built from ${windows.source} and ${tag} is ${source}, so the page would describe another build`,
  );
if (linux.source !== source)
  refuse(
    `the Linux manifest was built from ${linux.source} and ${tag} is ${source}, so the page would describe another build`,
  );

/* The two Windows manifests are written by two different steps, so they are compared rather than
 * trusted: the installer and the pack each appear in both. */
const same = (left, right, what) => {
  if (left !== right)
    refuse(`${what}: ${left} and ${right}, so one of the two manifests is about another build`);
};
same(runtime.installer.file, windows.installer.file, 'the two manifests name different installers');
same(
  runtime.installer.bytes,
  windows.installer.bytes,
  'the two manifests give the installer different sizes',
);
same(
  runtime.installer.sha256,
  windows.installer.sha256,
  'the two manifests give the installer different digests',
);
same(runtime.archive.file, windows.runtime.file, 'the two manifests name different runtime packs');
same(
  runtime.archive.bytes,
  windows.runtime.bytes,
  'the two manifests give the pack different sizes',
);
same(
  runtime.archive.sha256,
  windows.runtime.sha256,
  'the two manifests give the pack different digests',
);

const sum = (parts) => parts.reduce((total, part) => total + part.bytes, 0);
const parts = [...runtime.parts].sort(
  (left, right) =>
    Number(String(left.path).split('.part').at(-1)) -
    Number(String(right.path).split('.part').at(-1)),
);
const partsBytes = sum(parts);
if (parts.length && partsBytes !== runtime.archive.bytes)
  refuse(
    `the Windows parts are ${partsBytes} bytes and the pack is ${runtime.archive.bytes}, so the page would quote parts that are not the pack`,
  );

/* The Linux parts come from the release, and their sizes have to be the archive the manifest
 * describes. A page that names parts which do not join into the archive is worse than no page. */
const linuxParts = [...assets.values()]
  .filter((asset) => /^mute-linux-x64\.tar\.gz\.part\d+$/.test(asset.name))
  .sort(
    (left, right) =>
      Number(left.name.split('.part').at(-1)) - Number(right.name.split('.part').at(-1)),
  );
if (!linuxParts.length)
  refuse(
    `the release carries no mute-linux-x64.tar.gz.part* asset, so the page would describe a Linux pack that is not on it`,
  );
const linuxBytes = linuxParts.reduce((total, asset) => total + asset.size, 0);
if (linuxBytes !== linux.archive.bytes)
  refuse(
    `the Linux parts are ${linuxBytes} bytes and the archive is ${linux.archive.bytes}, so the page would quote parts that are not the archive`,
  );

/* The entry is the generator's output for this tag and this source, checked rather than trusted: if
 * it was generated for another version or another commit, the page and the entry would disagree, and
 * that is how a release came to describe a tree nobody was running. */
const notes = read(notesPath, 'the release entry');
const notesFor = new RegExp(
  `^## ${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} - \\d{4}-\\d{2}-\\d{2}$`,
  'm',
);
if (!notesFor.test(notes))
  refuse(
    `the entry at ${notesPath} has no "## ${version} - YYYY-MM-DD" heading, so it was generated for another version`,
  );
if (!notes.includes(`Source: \`${source}\``))
  refuse(
    `the entry at ${notesPath} does not name ${source} as its source, so the page and the entry would describe different builds`,
  );

const bytes = (value) => Number(value).toLocaleString('en-US');
const gb = (value) => (Number(value) / 1e9).toFixed(2);

const partList = (names) => {
  const written = names.map((name) => `\`${name.name}\` (${bytes(name.bytes)} bytes)`);
  if (written.length < 2) return written.join('');
  return `${written.slice(0, -1).join(', ')} and ${written.at(-1)}`;
};

const windowsParts = parts.map((part) => ({ name: part.path, bytes: part.bytes }));
const windowsTotal = windows.installer.bytes + runtime.archive.bytes;

const windowsFiles = windowsParts.length
  ? `the installer, ${bytes(windows.installer.bytes)} bytes, and the runtime pack in ${windowsParts.length} parts: ${partList(windowsParts)}`
  : `the installer, ${bytes(windows.installer.bytes)} bytes, and the runtime pack, \`${windows.runtime.file}\` (${bytes(runtime.archive.bytes)} bytes)`;
const windowsPut = windowsParts.length ? 'Put them all in one folder' : 'Put both in one folder';

const splitNote =
  windowsParts.length > 1
    ? `\nThe pack is ${bytes(runtime.archive.bytes)} bytes (${gb(runtime.archive.bytes)} GB), and GitHub caps a release file at 2 GiB, so the build cuts any pack over 1.6 GB into parts.\n`
    : '';

const body = `Mute ${version}, built from ${source}.

It ships for two platforms, and each has its own files: a Windows installer, and a Linux pack.

## Windows x64

Run \`${windows.installer.file}\`. It installs for the current user and starts Mute.

The whole download is ${bytes(windowsTotal)} bytes: ${windowsFiles}. ${windowsPut} and run the installer; it joins the parts itself and deletes nothing you downloaded.
${splitNote}
The build is unsigned, so Windows SmartScreen shows "Windows protected your PC" the first time: choose More info, then Run anyway. \`SHA256SUMS-win32-x64\` sits next to the installer and lists a line for the installer, the runtime pack and each part.

The private computer Mute runs tasks in needs WSL 2. If it is missing, Mute asks to install it, Windows asks for administrator approval, and you restart once; after the restart Mute continues where it left off.

## Linux x64

The Linux assets on this page are the Linux build, not Windows pieces: \`${linux.archive.file}\` is ${bytes(linux.archive.bytes)} bytes and arrives in ${linuxParts.length} parts: ${partList(linuxParts.map((asset) => ({ name: asset.name, bytes: asset.size })))}.

Download every part into one folder, then join and check them:

\`\`\`
cat mute-linux-x64.tar.gz.part* > mute-linux-x64.tar.gz
sha256sum -c SHA256SUMS-linux-x64
tar -xzf mute-linux-x64.tar.gz
\`\`\`

Then run \`Mute-linux-x64/mute\`. \`SHA256SUMS-linux-x64\` is the checksum of the joined file, which is what you have after the cat, and \`release-linux-x64.json\` names the commit it came from.

Two things the machine needs before Mute can run:

**Hardware virtualization.** The private computer is a virtual machine, so Mute needs \`/dev/kvm\`: turn on virtualization in your firmware settings (VT-x, AMD-V, SVM or "virtualization technology") and make sure your user can open \`/dev/kvm\`. Without it Mute still opens and its chat works, and it says plainly that its private computer cannot start rather than failing silently.

**A key store.** Mute keeps its secrets in the desktop key store, gnome-keyring or KWallet on KDE. On a machine with neither, and in a headless session where no keyring is unlocked, it stops at startup with \`MUTE_KEY_STORE_UNAVAILABLE\` and opens no window. A desktop session normally supplies one; a server or a bare X session may not.

${notes.trimEnd()}
`;

const out = flag('out');
if (out) {
  writeFileSync(out, body);
  console.log(
    `Wrote ${out}: ${version}, ${source.slice(0, 7)}, ${windowsParts.length} windows part(s), ${linuxParts.length} linux part(s), ${notes.trimEnd().split('\n').length} lines of entry.`,
  );
} else {
  process.stdout.write(body);
}

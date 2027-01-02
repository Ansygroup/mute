import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const releaseFiles = ['desktop/package.json', 'desktop/release.json', 'desktop/CHANGELOG.md'];
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const maximumNotesBytes = 64 * 1024;
const maximumHighlightsBytes = 8 * 1024;

export function releaseVideoDigest(release) {
  releaseVersion(release.version);
  if (!/^[a-f0-9]{40}$/.test(release.source ?? ''))
    throw new Error('The release video source must be a full Git commit hash.');
  return createHash('sha256')
    .update(
      JSON.stringify([release.version, release.source, releaseHighlights(release.highlights)]),
    )
    .digest('hex');
}

export function releaseVideo(release) {
  const video = release.video;
  if (video === undefined || video === null) return '';
  if (typeof video !== 'object' || Array.isArray(video))
    throw new Error('The release video metadata must be an object or null.');
  if (
    Object.keys(video).sort().join(',') !== 'releaseSha256,url' ||
    typeof video.url !== 'string' ||
    !/^https:\/\/github\.com\/user-attachments\/assets\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(
      video.url,
    )
  )
    throw new Error(
      'The release video must use a GitHub attachment URL without credentials or query parameters.',
    );
  if (video.releaseSha256 !== releaseVideoDigest(release))
    throw new Error(
      'The release video does not match the version, source or highlights. Generate it again.',
    );
  return video.url;
}

export async function attachReleaseVideo(root, url, path = releaseFiles[1]) {
  const release = await readJson(root, path);
  release.video = { url, releaseSha256: releaseVideoDigest(release) };
  releaseVideo(release);
  await writeFile(resolve(root, path), JSON.stringify(release, null, 2) + '\n');
  return release;
}

export function releaseHighlights(value) {
  if (value === undefined)
    throw new Error('No release highlights were supplied. Add public Markdown highlights.');
  if (typeof value !== 'string') throw new Error('The release highlights must be Markdown text.');
  if (!value.trim())
    throw new Error('The release highlights are empty. Add public Markdown highlights.');
  if (Buffer.byteLength(value) > maximumHighlightsBytes)
    throw new Error('The release highlights exceed 8 KiB. Shorten them.');
  return value.trim();
}

export function publicReleaseNotes(release, details, downloads = '') {
  if (!Object.hasOwn(release, 'highlights')) return details;
  return (
    [
      releaseVideo(release),
      releaseHighlights(release.highlights),
      downloads,
      `<details>\n<summary>All changes, installation requirements, and build details</summary>\n\n${details.trimEnd()}\n\n</details>`,
    ]
      .filter(Boolean)
      .join('\n\n') + '\n'
  );
}

export function releaseVersion(value) {
  if (typeof value !== 'string' || value.length > 64 || !versionPattern.test(value))
    throw new Error('MUTE_RELEASE_VERSION must be a stable semantic version, such as 0.1.0.');
  return value;
}

export function compareVersions(left, right) {
  const a = releaseVersion(left).split('.').map(BigInt);
  const b = releaseVersion(right).split('.').map(BigInt);
  for (let index = 0; index < a.length; index++)
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  return 0;
}

function git(root, args, allowMissing = false) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    if (allowMissing && error.status === 1) return null;
    throw new Error(`Unable to inspect Git history (${args[0]}).`);
  }
}

function repository(root) {
  if (resolve(git(root, ['rev-parse', '--show-toplevel']).trim()) !== resolve(root))
    throw new Error('Run the release script from the repository root.');
  if (git(root, ['rev-parse', '--is-shallow-repository']).trim() !== 'false')
    throw new Error('Desktop releases require the full Git history and tags.');
  return git(root, ['rev-parse', 'HEAD']).trim();
}

function tagExists(root, tag) {
  return git(root, ['show-ref', '--verify', '--quiet', `refs/tags/${tag}`], true) !== null;
}

// The previous release is the highest released version below this one, not the highest tag merged
// into the source. Those were the same question until 0.10.28 was cut on its own branch and never
// merged: from main, `tag --merged` answers 0.10.27 for a 0.10.29 release, so a cut that correctly
// named 0.10.28 was refused by the check that exists to validate it.
export function highestTag(root) {
  const tags = git(root, ['tag', '--list', 'mute-v*'])
    .split('\n')
    .filter(Boolean)
    .map((tag) => tag.slice('mute-v'.length))
    .filter((candidate) => versionPattern.test(candidate));
  if (!tags.length) return null;
  return `mute-v${tags.sort((left, right) => compareVersions(right, left))[0]}`;
}

export function previousRelease(root, version) {
  const tags = git(root, ['tag', '--list', 'mute-v*'])
    .split('\n')
    .filter(Boolean)
    .map((tag) => tag.slice('mute-v'.length))
    .filter((candidate) => versionPattern.test(candidate))
    .filter((candidate) => compareVersions(candidate, version) < 0);
  if (!tags.length) return null;
  return `mute-v${tags.sort((left, right) => compareVersions(right, left))[0]}`;
}

export function isReleaseMerge(pull, source, sourceRepository) {
  return Boolean(
    pull.merged_at &&
    pull.merge_commit_sha === source &&
    pull.base?.ref === 'main' &&
    pull.base?.repo?.full_name === sourceRepository &&
    pull.head?.ref === 'release/desktop' &&
    pull.head?.repo?.full_name === sourceRepository,
  );
}

async function readJson(root, file) {
  try {
    return JSON.parse(await readFile(resolve(root, file), 'utf8'));
  } catch {
    throw new Error(`Could not read ${file}.`);
  }
}

// A range is only worth reading if the history behind it is here. A shallow clone answers every
// question below with a smaller number and no error: on 2026-12-25 one produced a confident one-item
// entry for a range that holds 54 commits, and the only reason anyone caught it was that one item was
// too small to believe. That is luck, not a check, so the shape of the history is asked about first.
export function assertFullHistory(root) {
  if (git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true')
    throw new Error(
      'This clone is shallow, so the range between the tags cannot be read: every count it gives is too small and none of them is an error. Run `git fetch --unshallow` and generate the entry again.',
    );
}

function releaseCommits(root, previousTag, source, allowEmpty = false) {
  const exclusions = [':(exclude)desktop/release.json', ':(exclude)desktop/CHANGELOG.md'];
  const scope = previousTag ? ['.', ...exclusions] : ['desktop', ...exclusions];
  assertFullHistory(root);

  // A tag that does not resolve in this clone is not a tag with nothing behind it. Saying so is the
  // difference between "this release changed nothing" and "nobody fetched the history".
  if (previousTag && !tagExists(root, previousTag))
    throw new Error(
      `The previous tag ${previousTag} does not resolve in this clone, so the range cannot be read. Fetch the tags and generate the entry again.`,
    );

  // A release cut on its own branch is not an ancestor of the tree it is released from: 0.10.28's
  // commit lives only on release/0.10.28 and was never merged to main. The range is still the right
  // question - everything reachable from the source and not from the tag - so this is said out loud
  // rather than treated as a failure, and rather than being a reason to quietly pick another tag.
  if (previousTag && git(root, ['merge-base', '--is-ancestor', previousTag, source], true) === null)
    process.stderr.write(
      `release-notes: ${previousTag} is not an ancestor of ${source}, so the range is everything reachable from the source and not from the tag. That is the shape of a release cut on its own branch.\n`,
    );

  // The range and the number it holds, printed as part of the normal output, so the next person can
  // see 54 rather than trusting the list. The entry itself is unchanged.
  // Two numbers, because they answer different questions and a person checking this needs both: how
  // far apart the tags are, and how many of those commits touch the files the entry is built from.
  // A pathspec simplifies history, so the scoped number is always the smaller one and cannot be the
  // only number printed.
  const range = previousTag ? `${previousTag}..${source}` : source;
  const inRange = Number(git(root, ['rev-list', '--count', range]).trim());
  const count = Number(git(root, ['rev-list', '--count', range, '--', ...scope]).trim());
  process.stderr.write(
    `release-notes: reading ${range}: ${inRange} commit${inRange === 1 ? '' : 's'} between the tags, ${count} of them touching the files the entry is built from\n`,
  );
  if (!count && !allowEmpty)
    throw new Error(`The range ${range} holds no desktop commits, so there is nothing to release.`);
  if (count > 100)
    process.stderr.write(
      `release-notes: the range holds ${count} commits and the entry lists the newest 100.\n`,
    );

  if (
    !allowEmpty &&
    previousTag &&
    !git(root, ['diff', '--name-only', previousTag, source, '--', ...scope]).trim()
  )
    throw new Error('There are no changes to release since the previous desktop tag.');
  const entries = git(root, [
    'log',
    '--no-merges',
    '--max-count=101',
    '--format=%H%x00%s%x00%b%x00',
    previousTag ? `${previousTag}..${source}` : source,
    '--',
    ...scope,
  ]).split('\0');
  const commits = [];
  for (let index = 0; index + 2 < entries.length; index += 3) {
    const sha = entries[index].trim();
    const subject = entries[index + 1];
    if (!/^[a-f0-9]{40}$/.test(sha) || subject.length > 2000 || /[\r\n\0]/.test(subject))
      throw new Error('Commit history cannot be represented as bounded release notes.');
    commits.push({ sha, subject, body: entries[index + 2] });
  }
  if (!commits.length && !allowEmpty) throw new Error('There are no desktop changes to release.');
  return { commits, count, inRange };
}

export function currentNotes(changelog, version) {
  releaseVersion(version);
  const sections = [...changelog.matchAll(/^## (\d+\.\d+\.\d+) - (\d{4}-\d{2}-\d{2})$/gm)];
  if (sections[0]?.[1] !== version || sections.filter((entry) => entry[1] === version).length !== 1)
    throw new Error('The current desktop version must have one leading changelog section.');
  const notes = changelog.slice(sections[0].index, sections[1]?.index).trim() + '\n';
  if (Buffer.byteLength(notes) > maximumNotesBytes)
    throw new Error('The desktop release notes exceed 64 KiB.');
  return notes;
}

export function releaseNotes(root, version, previousTag, source, date, allowEmpty = false) {
  const { commits, count } = releaseCommits(root, previousTag, source, allowEmpty);
  const repository = `https://github.com/${process.env.GITHUB_REPOSITORY || 'Ansygroup/mute'}`;
  const groups = new Map(
    [
      'Breaking changes',
      'Features',
      'Fixes',
      'Performance',
      'Documentation',
      'Other changes',
      'Maintenance',
    ].map((name) => [name, []]),
  );
  // A truncated entry that does not say it is truncated is the same defect as an entry built from a
  // range nobody could read: confident and incomplete. This is disclosure, not a refusal, so it never
  // blocks a large release and never lets one lie about what it covers.
  const truncated =
    count > 100
      ? [`_This release covers ${count} commits, and the entry below names the newest 100._`, '']
      : [];
  const escape = (value) => value.replace(/[\\`*_~[\]<>]/g, '\\$&');
  for (const { sha, subject, body } of commits.slice(0, 100)) {
    const match = /^(\w+)(?:\(([^)]+)\))?(!)?:\s+(.+)$/.exec(subject);
    if (match?.[1] === 'chore' && match[2] === 'release') continue;
    const breaking = /(?:^|\n)BREAKING[ -]CHANGE:\s*(.+)/.exec(body);
    const group =
      match?.[3] || breaking
        ? 'Breaking changes'
        : {
            feat: 'Features',
            fix: 'Fixes',
            perf: 'Performance',
            docs: 'Documentation',
            build: 'Maintenance',
            ci: 'Maintenance',
            chore: 'Maintenance',
            refactor: 'Maintenance',
            test: 'Maintenance',
            style: 'Maintenance',
          }[match?.[1]] || 'Other changes';
    const title = (match?.[4] || subject).replace(/\s*\(#\d+\)$/, '');
    const scope = match?.[2] ? `**${escape(match[2])}:** ` : '';
    const pull = /\(#(\d+)\)$/.exec(subject);
    const link = pull
      ? `[#${pull[1]}](${repository}/pull/${pull[1]})`
      : `[commit](${repository}/commit/${sha})`;
    groups
      .get(group)
      .push(
        `- ${scope}${escape(title.charAt(0).toUpperCase() + title.slice(1))}${breaking ? ` — ${escape(breaking[1])}` : ''}. ${link} (${sha.slice(0, 7)})`,
      );
  }
  const notes = [
    `## ${version} - ${date}`,
    '',
    ...truncated,
    ...[...groups].flatMap(([name, entries]) =>
      !entries.length
        ? []
        : name === 'Maintenance'
          ? [
              '<details>',
              `<summary>Maintenance (${entries.length} changes)</summary>`,
              '',
              ...entries,
              '',
              '</details>',
              '',
            ]
          : [`### ${name}`, '', ...entries, ''],
    ),
    ...(!commits.length ? ['- Build of the same tested source.', ''] : []),
    ...(previousTag
      ? [`[Full changelog](${repository}/compare/${previousTag}...${source})`, '']
      : []),
    '<details>',
    '<summary>Build details</summary>',
    '',
    `Source: \`${source}\``,
    `Previous release: ${previousTag ? `\`${previousTag}\`` : 'none'}`,
    '',
    '</details>',
    '',
  ].join('\n');
  if (Buffer.byteLength(notes) > maximumNotesBytes)
    throw new Error('The desktop release notes exceed 64 KiB.');
  return notes;
}

export function automaticRelease(root, releases, sourceRepository, highlights, video) {
  const source = repository(root);
  if (git(root, ['status', '--porcelain', '--untracked-files=no']).trim())
    throw new Error('Automatic releases require clean tested source.');
  if (!Array.isArray(releases)) throw new Error('Desktop release history is unavailable.');
  const desktop = releases
    .filter((release) =>
      /^mute-v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(release.tag_name),
    )
    .sort((a, b) =>
      compareVersions(b.tag_name.slice('mute-v'.length), a.tag_name.slice('mute-v'.length)),
    );
  const previous = desktop.find((release) => release.draft === false);
  if (!previous) throw new Error('Automatic releases require a published desktop baseline.');
  const previousTag = previous.tag_name;
  if (
    !tagExists(root, previousTag) ||
    git(root, ['merge-base', '--is-ancestor', previousTag, source], true) === null
  )
    throw new Error('The latest published desktop tag must belong to this source history.');
  const marker = `Source: https://github.com/${sourceRepository}/commit/${source}`;
  const pending = desktop.find(
    (release) => release.draft === true && release.target_commitish === source,
  );
  let version;
  if (pending) {
    if (
      !pending.body?.includes(marker) ||
      compareVersions(
        pending.tag_name.slice('mute-v'.length),
        previousTag.slice('mute-v'.length),
      ) <= 0
    )
      throw new Error('The pending desktop release does not match this source and version.');
    version = pending.tag_name.slice('mute-v'.length);
  } else {
    const [major, minor, patch] = previousTag.slice('mute-v'.length).split('.');
    const reserved = new Set([
      ...desktop.map((release) => release.tag_name),
      ...git(root, ['tag', '--list', 'mute-v*']).trim().split('\n'),
    ]);
    let next = BigInt(patch) + 1n;
    while (reserved.has(`mute-v${major}.${minor}.${next}`)) next++;
    version = releaseVersion(`${major}.${minor}.${next}`);
  }
  const date = new Date().toISOString().slice(0, 10);
  return {
    version,
    previousTag,
    source,
    date,
    ...(highlights === undefined ? {} : { highlights: releaseHighlights(highlights) }),
    video: video ?? null,
    notes: releaseNotes(root, version, previousTag, source, date, true),
  };
}

export async function checkReleasePlan(root, input, path, digest) {
  const bytes = await readFile(resolve(root, path));
  if (
    !/^[a-f0-9]{64}$/.test(digest ?? '') ||
    createHash('sha256').update(bytes).digest('hex') !== digest
  )
    throw new Error('The release plan failed its checksum.');
  if (bytes.length > maximumNotesBytes + maximumHighlightsBytes + 1024)
    throw new Error('The desktop release plan is too large.');
  const plan = JSON.parse(bytes.toString('utf8'));
  const source = repository(root);
  if (
    ![
      'date,notes,previousTag,source,version',
      'date,highlights,notes,previousTag,source,version',
      'date,highlights,notes,previousTag,source,version,video',
    ].includes(Object.keys(plan).sort().join(',')) ||
    plan.version !== releaseVersion(input) ||
    plan.source !== source ||
    typeof plan.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(plan.date) ||
    !Number.isFinite(Date.parse(plan.date)) ||
    new Date(plan.date).toISOString().slice(0, 10) !== plan.date ||
    !/^mute-v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(plan.previousTag) ||
    compareVersions(plan.version, plan.previousTag.slice('mute-v'.length)) <= 0 ||
    !tagExists(root, plan.previousTag) ||
    git(root, ['status', '--porcelain', '--untracked-files=no']).trim()
  )
    throw new Error('The release plan does not match the clean tested source.');
  if (Object.hasOwn(plan, 'highlights')) releaseHighlights(plan.highlights);
  if (Object.hasOwn(plan, 'video')) releaseVideo(plan);
  if (plan.notes !== releaseNotes(root, plan.version, plan.previousTag, source, plan.date, true))
    throw new Error('The release plan notes do not match the source changes.');
  if (
    tagExists(root, `mute-v${plan.version}`) &&
    git(root, ['rev-parse', `refs/tags/mute-v${plan.version}^{commit}`]).trim() !== source
  )
    throw new Error('The desktop release tag already points to another commit.');
  return plan;
}

export async function configuredRelease(root) {
  const path = process.env.MUTE_RELEASE_PLAN || releaseFiles[1];
  const manifest = await readJson(root, path);
  return checkRelease(root, process.env.MUTE_RELEASE_VERSION || manifest.version);
}

export async function prepareRelease(root, input, highlights) {
  const source = repository(root);
  const previousTag = highestTag(root);
  const [major, minor, patch] = (
    previousTag?.slice('mute-v'.length) || (await readJson(root, releaseFiles[0])).version
  ).split('.');
  const version = releaseVersion(input || `${major}.${minor}.${BigInt(patch) + 1n}`);
  if (
    git(root, ['status', '--porcelain', '--untracked-files=normal', '--', ...releaseFiles]).trim()
  )
    throw new Error(
      'Commit or restore changes to the desktop release files before preparing a release.',
    );
  if (tagExists(root, `mute-v${version}`)) throw new Error(`Tag mute-v${version} already exists.`);
  const [pkg, changelog] = await Promise.all([
    readJson(root, releaseFiles[0]),
    readFile(resolve(root, releaseFiles[2]), 'utf8'),
  ]);
  const published = previousTag?.slice('mute-v'.length);
  if (
    published
      ? compareVersions(version, published) <= 0
      : compareVersions(version, releaseVersion(pkg.version)) < 0
  )
    throw new Error('The release version must increase beyond the previous desktop release.');
  const firstSection = changelog.search(/^## /m);
  const prefix = (firstSection < 0 ? changelog : changelog.slice(0, firstSection)).trimEnd();
  const history = (firstSection < 0 ? '' : changelog.slice(firstSection))
    .split(/^(?=## )/m)
    .filter((section) => {
      const shown = /^## (\S+) - /.exec(section)?.[1];
      return !(
        published &&
        versionPattern.test(shown ?? '') &&
        compareVersions(shown, published) > 0
      );
    })
    .join('')
    .trim();
  if (new RegExp(`^## ${version.replaceAll('.', '\\.')} - `, 'm').test(history))
    throw new Error(`The changelog already contains desktop version ${version}.`);
  const manifest = {
    version,
    previousTag,
    source,
    ...(highlights === undefined ? {} : { highlights: releaseHighlights(highlights) }),
    video: null,
  };
  const notes = releaseNotes(
    root,
    version,
    previousTag,
    source,
    new Date().toISOString().slice(0, 10),
  );
  pkg.version = version;
  const output = [
    JSON.stringify(pkg, null, 2) + '\n',
    JSON.stringify(manifest, null, 2) + '\n',
    `${prefix}\n\n${notes}${history ? `\n${history}\n` : ''}`,
  ];
  for (let index = 0; index < releaseFiles.length; index++)
    await writeFile(resolve(root, releaseFiles[index]), output[index]);
  return manifest;
}

export async function checkRelease(root, input) {
  const version = releaseVersion(input);
  if (process.env.MUTE_RELEASE_PLAN) {
    if (process.env.GITHUB_ACTIONS !== 'true')
      throw new Error('Generated release plans are only accepted in GitHub Actions.');
    return checkReleasePlan(
      root,
      version,
      process.env.MUTE_RELEASE_PLAN,
      process.env.MUTE_RELEASE_PLAN_SHA256,
    );
  }
  const head = repository(root);
  for (const file of releaseFiles) {
    const committed = git(root, ['show', `HEAD:${file}`]);
    if (committed !== (await readFile(resolve(root, file), 'utf8')))
      throw new Error(`Commit ${file} before validating the release.`);
  }
  const [pkg, manifest, changelog] = await Promise.all([
    readJson(root, releaseFiles[0]),
    readJson(root, releaseFiles[1]),
    readFile(resolve(root, releaseFiles[2]), 'utf8'),
  ]);
  if (
    releaseVersion(pkg.version) !== version ||
    manifest.version !== version ||
    ![
      'previousTag,source,version',
      'highlights,previousTag,source,version',
      'highlights,previousTag,source,version,video',
    ].includes(Object.keys(manifest).sort().join(',')) ||
    !/^[a-f0-9]{40}$/.test(manifest.source ?? '')
  )
    throw new Error('Desktop release manifest and package versions are inconsistent.');
  if (Object.hasOwn(manifest, 'highlights')) releaseHighlights(manifest.highlights);
  if (Object.hasOwn(manifest, 'video')) releaseVideo(manifest);
  if (git(root, ['merge-base', '--is-ancestor', manifest.source, head], true) === null)
    throw new Error('The release source must be an ancestor of the current commit.');
  if (
    git(root, ['diff', '--name-only', '-z', manifest.source, head])
      .split('\0')
      .some((file) => file && !releaseFiles.includes(file))
  )
    throw new Error('Source changes landed after release preparation; regenerate the release PR.');
  if (manifest.previousTag !== previousRelease(root, version))
    throw new Error('The manifest previous tag does not match the release source history.');
  if (
    manifest.previousTag &&
    compareVersions(version, manifest.previousTag.slice('mute-v'.length)) <= 0
  )
    throw new Error('The release version must exceed the previous desktop tag.');
  if (
    tagExists(root, `mute-v${version}`) &&
    git(root, ['rev-parse', `refs/tags/mute-v${version}^{commit}`]).trim() !== head
  )
    throw new Error('The desktop release tag already points to another commit.');
  const notes = currentNotes(changelog, version);
  if (
    !notes.includes(`\nSource: \`${manifest.source}\`\n`) ||
    !notes.includes(
      `\nPrevious release: ${manifest.previousTag ? `\`${manifest.previousTag}\`` : 'none'}\n`,
    ) ||
    !/^\- .+ \([a-f0-9]{7}\)$/m.test(notes)
  )
    throw new Error('The current changelog section does not match the release manifest.');
  return { ...manifest, notes };
}

async function main() {
  const args = process.argv.slice(2);
  if (
    args.length > (args[0] === '--video' ? 3 : args[0] === '--notes' ? 2 : 1) ||
    (args[0] === '--video' && !args[1]) ||
    (args.length && !['--check', '--notes', '--video'].includes(args[0]))
  )
    throw new Error(
      'Usage: prepare-desktop-release.mjs [--check | --notes [output-file] | --video URL [metadata-file]]',
    );
  const root = process.cwd();
  let version;
  if (!args.length) {
    const manifest = await prepareRelease(
      root,
      process.env.MUTE_RELEASE_VERSION,
      releaseHighlights(process.env.MUTE_RELEASE_HIGHLIGHTS),
    );
    version = manifest.version;
    if (process.env.MUTE_RELEASE_NOTES_FILE)
      await writeFile(
        process.env.MUTE_RELEASE_NOTES_FILE,
        publicReleaseNotes(
          manifest,
          currentNotes(await readFile(resolve(root, releaseFiles[2]), 'utf8'), version),
        ),
      );
    process.stdout.write(`Prepared mute-v${version} from ${manifest.source}.\n`);
  } else if (args[0] === '--video') {
    const release = await attachReleaseVideo(root, args[1], args[2]);
    version = release.version;
    process.stdout.write(`Recorded the video for mute-v${version}.\n`);
  } else {
    version = releaseVersion(
      process.env.MUTE_RELEASE_VERSION || (await configuredRelease(root)).version,
    );
    const release = await checkRelease(root, version);
    if (args[0] === '--notes') {
      const notes = publicReleaseNotes(release, release.notes);
      if (args[1]) await writeFile(resolve(root, args[1]), notes);
      else process.stdout.write(notes);
    } else process.stdout.write(`Validated mute-v${version}.\n`);
  }
  if (process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, `version=${version}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });

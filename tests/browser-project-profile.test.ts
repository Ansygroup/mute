import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';

import { createBrowserFixture } from './browser-fixture.ts';
import { stagedLoginBrowser } from './login-fixture.ts';

/**
 * A project's browser profile is the isolation, so it is keyed by the project and not by the
 * thread: two threads of one project share a profile, two projects never do, and a thread with
 * no project is the owner's own conversation, so it keeps the owner's profile and its sign-ins.
 */
async function launchedProfiles(
  threads: Array<{ id: string; project?: string }>,
  options: { perProject?: boolean } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), 'mute-project-profile-'));
  const browser = stagedLoginBrowser();
  const projects = new Map(
    threads.filter((one) => one.project).map((one) => [one.id, one.project!]),
  );
  const launched = new Set<string>();
  const commands: string[][] = [];
  const computer = createBrowserFixture({
    dataRoot: directory,
    ...options,
    projectOf: (id) => projects.get(id),
    run: async (executable, args, input) => {
      commands.push(args);
      if (args.includes('--profile') && args.includes('--session'))
        launched.add(args[args.indexOf('--profile') + 1]!);
      return browser.run(executable, args, input);
    },
  });
  try {
    for (const thread of threads)
      await computer.act(thread.id, { action: 'open', url: 'https://1.1.1.1/login' });
    return { profiles: [...launched], commands };
  } finally {
    await computer.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

/** A data root that already holds what an install had before projects had profiles of their own. */
async function installedDataRoot() {
  const directory = await mkdtemp(join(tmpdir(), 'mute-project-seed-'));
  const owner = resolve(directory, 'runtime/profiles/owner');
  await mkdir(resolve(owner, 'Default'), { recursive: true });
  await writeFile(resolve(owner, 'Default/Cookies'), 'signed-in');
  await writeFile(resolve(owner, 'SingletonLock'), 'a-running-browser');
  return directory;
}

test('two threads of one project open one profile', async () => {
  const { profiles } = await launchedProfiles([
    { id: 'alpha-one', project: 'alpha' },
    { id: 'alpha-two', project: 'alpha' },
  ]);
  assert.equal(profiles.length, 1);
  assert.match(profiles[0]!, /\/profiles\/project-[a-f0-9]{16}$/);
});

test('two projects open two profiles', async () => {
  const { profiles } = await launchedProfiles([
    { id: 'alpha-one', project: 'alpha' },
    { id: 'beta-one', project: 'beta' },
  ]);
  assert.equal(profiles.length, 2);
  assert.notEqual(profiles[0], profiles[1]);
  assert.ok(profiles.every((profile) => /\/profiles\/project-[a-f0-9]{16}$/.test(profile)));
});

test('isolation is on without being asked for', async () => {
  const { profiles } = await launchedProfiles([
    { id: 'alpha-one', project: 'alpha' },
    { id: 'beta-one', project: 'beta' },
  ]);
  assert.ok(profiles.every((profile) => !profile.endsWith('/profiles/owner')));
});

test('a thread with no project keeps the shared profile and its sign-ins', async () => {
  const { profiles } = await launchedProfiles([{ id: 'plain-one' }, { id: 'plain-two' }]);
  assert.ok(profiles.length >= 1);
  assert.ok(profiles.every((profile) => profile.endsWith('/profiles/owner')));
});

test('turning isolation off puts every thread back in the shared profile', async () => {
  const { profiles } = await launchedProfiles([{ id: 'alpha-one', project: 'alpha' }], {
    perProject: false,
  });
  assert.ok(profiles.length >= 1);
  assert.ok(profiles.every((profile) => profile.endsWith('/profiles/owner')));
});

test('the same project keeps one profile across two browsers', async () => {
  const first = await launchedProfiles([{ id: 'alpha-one', project: 'alpha' }]);
  const second = await launchedProfiles([{ id: 'alpha-two', project: 'alpha' }]);
  assert.equal(first.profiles.length, 1);
  assert.equal(second.profiles.length, 1);
  // The directory differs because each run gets its own data root; the profile name does not.
  assert.equal(basename(first.profiles[0]!), basename(second.profiles[0]!));
});

test('a new project profile starts as a copy of the shared profile', async () => {
  const directory = await installedDataRoot();
  const browser = stagedLoginBrowser();
  const computer = createBrowserFixture({
    dataRoot: directory,
    projectOf: (id) => (id === 'alpha-one' ? 'alpha' : undefined),
    run: browser.run,
  });
  try {
    await computer.act('alpha-one', { action: 'open', url: 'https://1.1.1.1/login' });
    const projects = resolve(directory, 'runtime/profiles');
    const seeded = (await readdir(projects)).filter((name) => name.startsWith('project-'));
    assert.equal(seeded.length, 1);
    const profile = resolve(projects, seeded[0]!);
    assert.equal(await readFile(resolve(profile, 'Default/Cookies'), 'utf8'), 'signed-in');
    // A lock file names a running browser, so a copy must not carry it into the new profile.
    assert.equal(await stat(resolve(profile, 'SingletonLock')).catch(() => null), null);
    // The shared profile is copied, never moved: the owner's own threads still use it.
    assert.equal(await readFile(resolve(projects, 'owner/Default/Cookies'), 'utf8'), 'signed-in');
  } finally {
    await computer.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a project that already has a profile is not copied into again', async () => {
  const directory = await installedDataRoot();
  const browser = stagedLoginBrowser();
  const open = async (id: string) => {
    const computer = createBrowserFixture({
      dataRoot: directory,
      projectOf: () => 'alpha',
      run: browser.run,
    });
    try {
      await computer.act(id, { action: 'open', url: 'https://1.1.1.1/login' });
    } finally {
      await computer.dispose();
    }
  };
  try {
    await open('alpha-one');
    const projects = resolve(directory, 'runtime/profiles');
    const name = (await readdir(projects)).find((entry) => entry.startsWith('project-'))!;
    // The owner signs in somewhere else after the project's first launch.
    await writeFile(resolve(projects, 'owner/Default/Cookies'), 'signed-in-elsewhere');
    await open('alpha-two');
    assert.equal(await readFile(resolve(projects, name, 'Default/Cookies'), 'utf8'), 'signed-in');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the owner browser launching does not close a project browser', async () => {
  const { commands } = await launchedProfiles([
    { id: 'alpha-one', project: 'alpha' },
    { id: 'plain-one' },
  ]);
  assert.ok(commands.some((args) => args.includes('--profile')));
  assert.equal(
    commands.filter((args) => args.includes('--all')).length,
    0,
    'an owner launch must not close every browser in the namespace',
  );
});

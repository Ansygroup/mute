import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';

import { createBrowserFixture } from './browser-fixture.ts';
import { stagedLoginBrowser } from './login-fixture.ts';

/**
 * A project's browser profile is the isolation, so it is keyed by the project and not by the
 * thread: two threads of one project share a profile, two projects never do, and a thread with
 * no project keeps the profile it had before there was one to name.
 */
async function launchedProfiles(
  threads: Array<{ id: string; project?: string }>,
  options: { perProject?: boolean } = { perProject: true },
) {
  const directory = await mkdtemp(join(tmpdir(), 'nod-project-profile-'));
  const browser = stagedLoginBrowser();
  const projects = new Map(
    threads.filter((one) => one.project).map((one) => [one.id, one.project!]),
  );
  const launched = new Set<string>();
  const computer = createBrowserFixture({
    dataRoot: directory,
    ...options,
    projectOf: (id) => projects.get(id),
    run: async (executable, args, input) => {
      if (args.includes('--profile') && args.includes('--session'))
        launched.add(args[args.indexOf('--profile') + 1]!);
      return browser.run(executable, args, input);
    },
  });
  try {
    for (const thread of threads)
      await computer.act(thread.id, { action: 'open', url: 'https://1.1.1.1/login' });
    return [...launched];
  } finally {
    await computer.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

test('two threads of one project open one profile', async () => {
  const profiles = await launchedProfiles([
    { id: 'alpha-one', project: 'alpha' },
    { id: 'alpha-two', project: 'alpha' },
  ]);
  assert.equal(profiles.length, 1);
  assert.match(profiles[0]!, /\/profiles\/project-[a-f0-9]{16}$/);
});

test('two projects open two profiles', async () => {
  const profiles = await launchedProfiles([
    { id: 'alpha-one', project: 'alpha' },
    { id: 'beta-one', project: 'beta' },
  ]);
  assert.equal(profiles.length, 2);
  assert.notEqual(profiles[0], profiles[1]);
  assert.ok(profiles.every((profile) => /\/profiles\/project-[a-f0-9]{16}$/.test(profile)));
});

test('a thread without a project still gets its own profile', async () => {
  const profiles = await launchedProfiles([{ id: 'plain-one' }, { id: 'plain-two' }]);
  assert.equal(profiles.length, 2);
  assert.notEqual(profiles[0], profiles[1]);
});

test('with the flag off a project thread still opens the owner profile', async () => {
  const profiles = await launchedProfiles([{ id: 'alpha-one', project: 'alpha' }], {
    perProject: false,
  });
  assert.ok(profiles.length >= 1);
  assert.ok(profiles.every((profile) => profile.endsWith('/profiles/owner')));
});

test('the same project keeps one profile across two browsers', async () => {
  const first = await launchedProfiles([{ id: 'alpha-one', project: 'alpha' }]);
  const second = await launchedProfiles([{ id: 'alpha-two', project: 'alpha' }]);
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  // The directory differs because each run gets its own data root; the profile name does not.
  assert.equal(basename(first[0]!), basename(second[0]!));
});

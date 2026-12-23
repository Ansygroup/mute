import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createApiAnything } from '../src/providers/api-anything.ts';

const specs = {
  'fake-site': {
    name: 'fake-site',
    baseUrl: 'https://example.com',
    operations: [
      {
        name: 'search',
        readOnly: true,
        params: [
          { name: 'q', type: 'string', required: true, pattern: '^[a-z ]{1,20}$' },
          { name: 'page', type: 'string', required: false, pattern: '^\\d{1,3}$' },
        ],
      },
      { name: 'post', readOnly: false, params: [{ name: 'q', type: 'string', required: true }] },
    ],
  },
};

async function harness(answer: unknown = { ok: true, data: [{ title: 'one' }], ms: 12, tier: 1 }) {
  const root = await mkdtemp(join(tmpdir(), 'site-reads-'));
  await mkdir(join(root, 'sites'), { recursive: true });
  await mkdir(join(root, 'dist'), { recursive: true });
  for (const [name, spec] of Object.entries(specs)) {
    await writeFile(join(root, 'sites', `${name}.json`), JSON.stringify(spec));
  }
  const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv | undefined }> = [];
  const siteReads = createApiAnything({
    root,
    stateDir: join(root, 'state'),
    run: async (command, args, options) => {
      calls.push({ args, env: options?.env });
      return { stdout: JSON.stringify(answer), stderr: '', exitCode: 0 };
    },
  });
  return {
    root,
    stateDir: join(root, 'state'),
    calls,
    siteReads,
    done: () => rm(root, { recursive: true, force: true }),
  };
}

const signal = new AbortController().signal;

test('a declared read runs with a browserless tier and a clean local-only environment', async () => {
  const { calls, siteReads, done, stateDir } = await harness();
  try {
    const result = await siteReads.read(
      { site: 'fake-site', operation: 'search', params: { q: 'usb c' } },
      signal,
    );
    assert.deepEqual(result.data, [{ title: 'one' }]);
    assert.equal(result.tier, 1);
    const [call] = calls;
    assert.ok(call);
    assert.deepEqual(call.args.slice(1), [
      'call',
      'fake-site',
      'search',
      'q=usb c',
      '--max-tier',
      '1',
      '--max-chars',
      '8000',
    ]);
    assert.equal(call.env?.API_ANYTHING_LOCAL_ONLY, '1');
    assert.equal(call.env?.API_ANYTHING_HOME, stateDir);
    assert.equal(call.env?.HOME, stateDir);
    assert.equal(call.env?.MUTE_VAULT_KEY, undefined);
  } finally {
    await done();
  }
});

test('a site the installed list does not declare is refused before anything runs', async () => {
  const { calls, siteReads, done } = await harness();
  try {
    await assert.rejects(
      siteReads.read({ site: 'other-site', operation: 'search', params: {} }, signal),
      /not in the installed site list/,
    );
    assert.equal(calls.length, 0);
  } finally {
    await done();
  }
});

test('an operation the site does not declare is refused', async () => {
  const { siteReads, done } = await harness();
  try {
    await assert.rejects(
      siteReads.read({ site: 'fake-site', operation: 'archive', params: {} }, signal),
      /has no archive/,
    );
  } finally {
    await done();
  }
});

test('an operation that writes is refused', async () => {
  const { calls, siteReads, done } = await harness();
  try {
    await assert.rejects(
      siteReads.read({ site: 'fake-site', operation: 'post', params: { q: 'x' } }, signal),
      /is not a read/,
    );
    assert.equal(calls.length, 0);
  } finally {
    await done();
  }
});

test('a parameter the operation does not declare is refused', async () => {
  const { siteReads, done } = await harness();
  try {
    await assert.rejects(
      siteReads.read(
        { site: 'fake-site', operation: 'search', params: { q: 'usb', login: 'x' } },
        signal,
      ),
      /takes no login/,
    );
  } finally {
    await done();
  }
});

test('a missing required parameter is refused', async () => {
  const { siteReads, done } = await harness();
  try {
    await assert.rejects(
      siteReads.read({ site: 'fake-site', operation: 'search', params: {} }, signal),
      /needs q/,
    );
  } finally {
    await done();
  }
});

test('a value that does not match the declared shape is refused', async () => {
  const { siteReads, done } = await harness();
  try {
    await assert.rejects(
      siteReads.read({ site: 'fake-site', operation: 'search', params: { q: 'USB' } }, signal),
      /does not match the shape/,
    );
  } finally {
    await done();
  }
});

test('a value that starts like a flag is refused', async () => {
  const { siteReads, done } = await harness();
  try {
    await assert.rejects(
      siteReads.read(
        { site: 'fake-site', operation: 'search', params: { q: 'usb', page: '-1' } },
        signal,
      ),
      /starts like a flag/,
    );
  } finally {
    await done();
  }
});

test('an answer that failed is reported as a failure without its page text', async () => {
  const { siteReads, done } = await harness({
    ok: false,
    class: 'blocked',
    data: 'long page text',
  });
  try {
    await assert.rejects(
      siteReads.read({ site: 'fake-site', operation: 'search', params: { q: 'usb' } }, signal),
      (error: Error) => error.message === 'Site read failed: blocked.',
    );
  } finally {
    await done();
  }
});

test('an answer that needed a browser is refused', async () => {
  const { siteReads, done } = await harness({ ok: true, data: [], ms: 5, tier: 3 });
  try {
    await assert.rejects(
      siteReads.read({ site: 'fake-site', operation: 'search', params: { q: 'usb' } }, signal),
      /needs a browser/,
    );
  } finally {
    await done();
  }
});

test('the catalog lists declared reads and hides operations that write', async () => {
  const { siteReads, done } = await harness();
  try {
    assert.deepEqual(await siteReads.operations('fake-site'), [
      { site: 'fake-site', operation: 'search', params: ['q', 'page'] },
    ]);
  } finally {
    await done();
  }
});

// The download that names its own cause. A transient fetch of one pinned license file on a runner cost
// a whole dispatch, because the failure said only "A Windows runtime download failed." - no URL, no
// status, no second attempt. These cases watch the two things that fix has to be true of: a 503 is
// retried once, and a 404 is an answer that is reported rather than retried.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { download } from '../scripts/download-verified.mjs';

const body = 'mute runtime';
const checksum = createHash('sha256').update(body).digest('hex');

function answer(status, { url = 'https://example.test/part', text = body } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 503 ? 'Service Unavailable' : status === 404 ? 'Not Found' : 'OK',
    url,
    body: new Blob([text]).stream(),
  };
}

test('a 503 is retried once and the second answer is used', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-download-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(url);
    return calls.length === 1 ? answer(503) : answer(200);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  const target = join(directory, 'part');
  await download('https://example.test/part', checksum, target);
  assert.equal(calls.length, 2, 'the first failure was retried exactly once');
  assert.equal(await readFile(target, 'utf8'), body);
});

test('a 404 is reported with the URL and the status, and is not retried', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-download-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(url);
    return answer(404, { url });
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  await assert.rejects(
    download('https://example.test/missing', checksum, join(directory, 'part')),
    (error) => {
      assert.match(error.message, /https:\/\/example\.test\/missing/);
      assert.match(error.message, /answered 404 Not Found/);
      return true;
    },
  );
  assert.equal(calls.length, 1, 'an answer is not retried');
});

test('a redirect that leaves https is named, and a wrong digest names the URL', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-download-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const original = globalThis.fetch;
  globalThis.fetch = async () => answer(200, { url: 'http://example.test/part' });
  t.after(() => {
    globalThis.fetch = original;
  });
  await assert.rejects(
    download('https://example.test/part', checksum, join(directory, 'part')),
    (error) => {
      assert.match(error.message, /redirected to http:\/\/example\.test\/part/);
      return true;
    },
  );
  globalThis.fetch = async () => answer(200);
  await assert.rejects(
    download('https://example.test/part', 'f'.repeat(64), join(directory, 'other')),
    (error) => {
      assert.match(error.message, /integrity check: https:\/\/example\.test\/part/);
      return true;
    },
  );
});

test('a fetch that throws is retried once and then names the URL', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-download-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(url);
    throw new Error('ECONNRESET');
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  await assert.rejects(
    download('https://example.test/part', checksum, join(directory, 'part')),
    (error) => {
      assert.match(error.message, /could not be reached/);
      assert.match(error.message, /ECONNRESET/);
      return true;
    },
  );
  assert.equal(calls.length, 2);
});

// The download has to survive the three things that happen to a 2.3 GB file: the connection drops,
// The bytes are not the ones asked for, and the disk has no room. Each of those has one answer here,
// And the test drives the real fetch and the real filesystem against a server that behaves.

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  downloadVerified,
  LocalModelDownloadError,
} from '../src/providers/local-model/download.ts';

const payload = randomBytes(400_000);
const sha256 = createHash('sha256').update(payload).digest('hex');

interface Served {
  url: string;
  ranges: Array<string | undefined>;
  close(): Promise<void>;
}

async function serve(body: Buffer, options: { truncateAfter?: number } = {}): Promise<Served> {
  const ranges: Array<string | undefined> = [];
  const server: Server = createServer((request, response) => {
    const range = request.headers.range;
    ranges.push(range);
    if (range) {
      const start = Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0);
      response.writeHead(206, {
        'content-type': 'application/octet-stream',
        'content-range': `bytes ${start}-${body.length - 1}/${body.length}`,
        'content-length': String(body.length - start),
      });
      response.end(body.subarray(start));
      return;
    }
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(body.length),
    });
    if (options.truncateAfter === undefined) {
      response.end(body);
      return;
    }
    response.write(body.subarray(0, options.truncateAfter));
    // A connection that dies mid-file is what a laptop lid closing looks like to the client.
    setTimeout(() => response.destroy(), 20);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/model.gguf`,
    ranges,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

const job = (url: string, bytes = payload.length, digest = sha256) => ({
  url,
  bytes,
  sha256: digest,
  file: 'model.gguf',
});

test('a download that completes is the file that was asked for', async () => {
  const served = await serve(payload);
  const directory = await mkdtemp(join(tmpdir(), 'local-model-download-'));
  try {
    const path = await downloadVerified(job(served.url), directory);
    assert.deepEqual(await readFile(path), payload);
    // The second call is the start-up path: the file is there and correct, so nothing is fetched.
    await downloadVerified(job(served.url), directory);
    assert.equal(served.ranges.length, 1);
  } finally {
    await served.close();
  }
});

test('a partial file is resumed from where it stopped, not from zero', async () => {
  const served = await serve(payload);
  const directory = await mkdtemp(join(tmpdir(), 'local-model-resume-'));
  try {
    const start = 150_000;
    await writeFile(join(directory, 'model.gguf.part'), payload.subarray(0, start));
    const progress: number[] = [];
    const path = await downloadVerified(job(served.url), directory, {
      onProgress: (received) => progress.push(received),
    });
    assert.deepEqual(served.ranges, [`bytes=${start}-`]);
    assert.deepEqual(await readFile(path), payload);
    assert.ok(progress.length > 0, 'the owner sees the bytes arrive');
    assert.ok(progress[0] >= start, `progress starts at the resumed point, ${progress[0]}`);
  } finally {
    await served.close();
  }
});

test('bytes that do not match the checksum are deleted, not installed', async () => {
  const wrong = randomBytes(payload.length);
  const served = await serve(wrong);
  const directory = await mkdtemp(join(tmpdir(), 'local-model-checksum-'));
  try {
    await assert.rejects(
      () => downloadVerified(job(served.url), directory),
      (error: Error) => {
        assert.ok(error instanceof LocalModelDownloadError);
        assert.match(error.message, /did not match its checksum/);
        return true;
      },
    );
    await assert.rejects(() => readFile(join(directory, 'model.gguf')), /ENOENT/);
    await assert.rejects(() => readFile(join(directory, 'model.gguf.part')), /ENOENT/);
  } finally {
    await served.close();
  }
});

test('a connection that drops keeps the bytes it received, so the next try resumes', async () => {
  const served = await serve(payload, { truncateAfter: 100_000 });
  const directory = await mkdtemp(join(tmpdir(), 'local-model-drop-'));
  try {
    await assert.rejects(
      () => downloadVerified(job(served.url), directory),
      (error: Error) => {
        assert.match(error.message, /resumes/);
        return true;
      },
    );
    const kept = await readFile(join(directory, 'model.gguf.part'));
    assert.ok(kept.length > 0 && kept.length < payload.length, `kept ${kept.length} bytes`);
  } finally {
    await served.close();
  }
});

test('a disk without room is refused before a byte is fetched', async () => {
  const served = await serve(payload);
  const directory = await mkdtemp(join(tmpdir(), 'local-model-disk-'));
  try {
    await assert.rejects(
      () =>
        downloadVerified(job(served.url), directory, {
          freeSpace: async () => 1_000,
          reserveBytes: 1_000_000,
        }),
      (error: Error) => {
        assert.match(error.message, /GB free/);
        assert.match(error.message, /Free \d/);
        return true;
      },
    );
    assert.deepEqual(served.ranges, []);
  } finally {
    await served.close();
  }
});

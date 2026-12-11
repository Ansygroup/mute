import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

type OpenBrowser = (options: {
  outDir: string;
  redact: (text: string) => string;
  carries: (text: string) => boolean;
  launchDeadlineMs?: number;
  launchAttempts?: number;
}) => Promise<unknown>;

// The driver is a script rather than a typed module, so its shape is named here.
const { openBrowser } = (await import('../scripts/lib/browser-driver.mjs')) as {
  openBrowser: OpenBrowser;
};

// A browser that is alive but never opens its port has to be waited for by a deadline the caller
// Sets, not by a number inside the loop: run 48692434281 job 149671274582 failed twice at ten
// Seconds with the browser still running and an empty stderr.

test('a browser that never opens its port is waited for the deadline it was given', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'launch-deadline-'));
  const fake = join(dir, 'chrome.sh');
  writeFileSync(fake, '#!/bin/sh\nsleep 5\n');
  chmodSync(fake, 0o755);
  const previous = process.env.CHROME_BIN;
  process.env.CHROME_BIN = fake;
  try {
    await assert.rejects(
      openBrowser({
        outDir: dir,
        redact: (text) => text,
        carries: () => false,
        launchDeadlineMs: 150,
        launchAttempts: 2,
      }),
      (error: Error) => {
        // The wait polls every 100 ms, so the reported time is the deadline rounded up to the next
        // Poll; anything near ten seconds means the deadline the caller gave was ignored.
        const waited = Number(/after (\d+)ms/.exec(error.message)?.[1]);
        assert.ok(waited >= 150 && waited < 600, `waited ${waited}ms for a 150ms deadline`);
        assert.match(error.message, /2 attempts, 150ms deadline each/);
        // The total names every attempt's wait plus the pause between them, so a message alone says
        // Whether three attempts were spent or one.
        const total = Number(/(\d+)ms in total/.exec(error.message)?.[1]);
        assert.ok(total >= waited * 2, `total ${total}ms for two waits of ${waited}ms`);
        assert.match(error.message, /attempt 1:/);
        assert.match(error.message, /attempt 2:/);
        assert.doesNotMatch(error.message, /attempt 3:/);
        return true;
      },
    );
  } finally {
    if (previous === undefined) delete process.env.CHROME_BIN;
    else process.env.CHROME_BIN = previous;
  }
});

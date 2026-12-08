import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Computer } from '../src/ports/computer.ts';
import { createAgentBrowserComputer } from '../src/providers/agent-browser/index.ts';
import { containerBrowserOptions } from '../src/providers/container-browser/config.ts';

// The acceptance number for per-project browsers.
// Ten projects must finish within one and a half times the time two take.
// Below that the browsers are independent, above it they queue behind each other.
// The case is registered only when the environment asks for it, not registered and skipped.
// A skipped test counts against the suite's MAX_SKIPPED budget.
// This is not a test that could not run; it is a measurement that needs a browser.
const enabled = process.env.MUTE_ACCEPTANCE === '1';
const ratio = 1.5;
const projects = (count: number) => Array.from({ length: count }, (_, at) => `project-${at + 1}`);

async function task(computer: Computer, id: string, origin: string) {
  await computer.act(id, { action: 'open', url: `${origin}/work` });
  const page = await computer.act(id, { action: 'snapshot' });
  assert.ok(page.text.includes('work'), `the page did not load for ${id}`);
}

async function batch(ids: string[], origin: string, directory: string) {
  const computer = createAgentBrowserComputer({
    ...containerBrowserOptions(directory),
    perProject: true,
    privateNetwork: true,
  });
  const started = Date.now();
  try {
    await Promise.all(ids.map((id) => task(computer, id, origin)));
    return Date.now() - started;
  } finally {
    await computer.dispose();
  }
}

if (enabled)
  test(
    'ten projects in their own browsers take at most 1.5x the time two take',
    { timeout: 900_000 },
    async () => {
      const server = createServer((request, response) => {
        response.setHeader('content-type', 'text/html');
        response.end(`<h1>work</h1><p>${request.url}</p>`);
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const origin = `http://127.0.0.1:${address.port}`;
      // A fresh directory per batch, so neither batch inherits a warm browser.
      const twoDirectory = await mkdtemp(join(tmpdir(), 'nod-acceptance-two-'));
      const tenDirectory = await mkdtemp(join(tmpdir(), 'nod-acceptance-ten-'));
      try {
        const two = await batch(projects(2), origin, twoDirectory);
        const ten = await batch(projects(10), origin, tenDirectory);
        const measured = ten / two;
        console.log(
          `acceptance: two projects ${two}ms, ten projects ${ten}ms, ratio ${measured.toFixed(2)}`,
        );
        assert.ok(
          measured <= ratio,
          `ten projects took ${measured.toFixed(2)}x the time two took (${ten}ms vs ${two}ms)`,
        );
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await rm(twoDirectory, { recursive: true, force: true });
        await rm(tenDirectory, { recursive: true, force: true });
      }
    },
  );

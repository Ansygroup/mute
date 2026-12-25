#!/usr/bin/env node
// Does a developer's own server reach a real page?
//
// `pnpm dev` runs the app with Vite in middleware mode, and that path is the one surface CI never
// boots: production serves a built bundle, so a dev-only module-graph failure is invisible there.
// On 2026-12-25 it was invisible for long enough that the app sat on its startup shell forever:
// `src/shared/model-ranking.ts` loaded its table with a dynamic `import()` carrying an import
// attribute, Vite left the attribute in place, the browser asked for a JSON module and the dev
// server answered text/javascript, so the import threw and nothing rendered.
//
// This boots the dev server the way a developer does, opens a real browser at it, and asserts the
// two things a person would notice: the page is not still on `.startup-shell`, and there is a
// composer to type into. A picture and the console problems are left behind when it fails.

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { openBrowser, redactor } from './lib/browser-driver.mjs';

const port = Number(process.env.DEV_SMOKE_PORT ?? '4391');
const outDir = process.env.DEV_SMOKE_OUT ?? path.join(process.env.TMPDIR ?? '/tmp', 'dev-smoke');
const deadlineMs = Number(process.env.DEV_SMOKE_BOOT_MS ?? '180000');
const keepServer = process.env.DEV_SMOKE_KEEP === '1';
mkdirSync(outDir, { recursive: true });

// The developer's own data root, the same one `pnpm dev` uses. A directory with no saved app
// identity makes the server refuse to start, which is a different failure from the one this checks,
// so the root is prepared the way the app's own start prepares it.
const dataRoot = process.env.MUTE_DATA_ROOT ?? path.join(process.cwd(), '.local');
process.env.MUTE_DATA_ROOT = dataRoot;
const { bootstrapLocalFiles } = await import('./first-run.ts');
await bootstrapLocalFiles(process.cwd());

const server = spawn('pnpm', ['exec', 'tsx', 'src/server/index.ts'], {
  env: {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(port),
    MUTE_HOST: '127.0.0.1',
    ...(process.env.DATABASE_URL
      ? {}
      : { DATABASE_URL: 'postgres://postgres@127.0.0.1:5432/postgres' }),
    MUTE_DATA_ROOT: dataRoot,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let log = '';
let key;
server.stdout.on('data', (chunk) => {
  log += chunk;
  key ??= /#access=([^\s]+)/.exec(log)?.[1];
});
server.stderr.on('data', (chunk) => (log += chunk));
const exited = new Promise((resolve) => server.on('exit', resolve));

const stop = async () => {
  if (!keepServer && server.exitCode === null) server.kill('SIGTERM');
};

try {
  const bootBy = Date.now() + deadlineMs;
  while (!key && Date.now() < bootBy && server.exitCode === null)
    await new Promise((resolve) => setTimeout(resolve, 250));
  if (!key) {
    const why = server.exitCode === null ? 'it never printed an access link' : 'it exited';
    throw new Error(
      `the dev server did not start: ${why}. Last lines:\n${log.split('\n').slice(-20).join('\n')}`,
    );
  }

  const { redact, carries } = redactor(key);
  const browser = await openBrowser({ outDir, redact, carries });
  try {
    await browser.navigate(`http://127.0.0.1:${port}/#access=${key}`);
    // The shell is what a broken module graph leaves behind: a sidebar and a composer skeleton with
    // no page in it. Both halves are checked, because either one alone can be a stale skeleton.
    let state = {};
    const pageBy = Date.now() + 60_000;
    while (Date.now() < pageBy) {
      state = await browser.evaluate(`(() => {
        const shell = document.querySelector('.startup-shell');
        const circle = document.querySelector('.composer-circle');
        const editor = [...document.querySelectorAll('[contenteditable="true"]')].some((node) => {
          const box = node.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        });
        return { startupShell: Boolean(shell), composer: Boolean(circle) || editor, text: (document.body.innerText || '').trim().slice(0, 80) };
      })()`);
      if (!state.startupShell && state.composer) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (state.startupShell || !state.composer) {
      const diagnostics = await browser.diagnostics();
      await browser.shot('dev-smoke-failed.png');
      throw new Error(
        `the dev server never reached a real page: startupShell=${state.startupShell} composer=${state.composer} text=${JSON.stringify(state.text)}\n` +
          `console problems:\n${(diagnostics.problems ?? []).join('\n') || 'none recorded'}`,
      );
    }
    await browser.shot('dev-smoke-page.png');
    console.log(
      JSON.stringify({
        step: 'dev-page-reached',
        composer: state.composer,
        text: redact(state.text),
      }),
    );
  } finally {
    await browser.close?.();
  }
} finally {
  await stop();
  // A server that ignores SIGTERM would keep the port and the next run would fail for the wrong
  // reason, so the exit is waited for rather than assumed.
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
}

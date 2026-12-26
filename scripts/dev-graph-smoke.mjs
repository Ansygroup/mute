#!/usr/bin/env node
// Does the dev module graph serve, and does the page render past its startup shell?
//
// This is the check for the failure that was invisible for weeks: on 2026-12-25 the app sat on
// `.startup-shell` forever under `pnpm dev`, because `src/shared/model-ranking.ts` loaded its table
// with a dynamic `import()` carrying `with { type: 'json' }`. Vite's dev server rewrites a *static*
// JSON import into a module it serves itself and leaves a dynamic one alone, attribute and all, so
// the browser asked for a JSON module, the server answered `text/javascript`, strict MIME checking
// refused it, the import threw and React never mounted. Production bundles the JSON and never makes
// that request, which is why no CI job could see it.
//
// WHAT THIS DOES NOT COVER: it does not boot the app's own server. There is no database, no
// integration identity and no API behind this: Vite runs in middleware mode over a stub that answers
// the handful of reads the first screen makes. The full boot is a separate piece of work and a
// separate todo, because the app keeps its integration-identity checkpoint in the database and its
// key files in the data root, so a data root and a database have to be created together; a fresh
// root against an existing database dies with "Mute's saved app identity is missing" before it
// serves a page. For the same reason this check does not read the app's `.env`: when it was written,
// a `DATABASE_URL` set there did not reach a server booted from this checkout, so a fresh database
// stayed empty. Nothing here depends on either.
//
// What it does prove is the class that broke: every module the first screen imports is served with a
// type the browser accepts, the app mounts, and the composer is reachable.

import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { openBrowser, redactor } from './lib/browser-driver.mjs';

const port = Number(process.env.DEV_GRAPH_PORT ?? '4392');
const outDir =
  process.env.DEV_GRAPH_OUT ?? path.join(process.env.TMPDIR ?? '/tmp', 'dev-graph-smoke');
mkdirSync(outDir, { recursive: true });

// The first screen's reads, answered by hand. Anything else the page asks for gets an empty object,
// which is what the page does with a route it does not know: it renders, it just has nothing to show.
const state = {
  threadId: 'dev-graph-smoke',
  messages: [],
  turns: [],
  activity: [],
  tasks: [],
  verificationRequests: [],
  configuration: {
    provider: 'stub',
    model: 'stub',
    llmReady: true,
    modelReconnect: false,
    integrationsReady: false,
    conversationResetEnabled: false,
  },
};
const answers = {
  // The session gate runs before the page: without a valid one the app draws "Your account could not
  // be opened" instead of the chat, which is a different failure from the one this checks.
  '/api/session': {
    user: {
      id: 'dev-graph-smoke',
      name: 'Dev graph smoke',
      email: null,
      avatarUrl: null,
    },
    settings: {
      theme: 'system',
      onboardingCompleted: true,
      usageData: false,
      traces: false,
      freeTier: false,
    },
    capabilities: { developer: false, turnTraces: false, traces: false, updatesEmail: false },
  },
  '/api/state': state,
  '/api/apps': [],
  '/api/trust': {},
  '/api/models': { connections: [], selection: null },
  '/api/transcription/status': { enabled: false },
  '/api/speech': { transcription: false },
};

const { createServer: createVite } = await import('vite');
const vite = await createVite({
  server: { middlewareMode: true },
  appType: 'spa',
  logLevel: 'warn',
});
const server = createServer((request, response) => {
  const url = (request.url ?? '/').split('?')[0];
  if (url in answers) {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(answers[url]));
    return;
  }
  if (url.startsWith('/api/')) {
    response.setHeader('content-type', 'application/json');
    response.end('{}');
    return;
  }
  vite.middlewares(request, response, () => {
    response.statusCode = 404;
    response.end('not found');
  });
});
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

const { redact, carries } = redactor('');
let browser;
try {
  browser = await openBrowser({ outDir, redact, carries });
  await browser.navigate(`http://127.0.0.1:${port}/`);
  let state_ = {};
  const deadline = Date.now() + Number(process.env.DEV_GRAPH_WAIT_MS ?? '60000');
  while (Date.now() < deadline) {
    state_ = await browser.evaluate(`(() => {
      const shell = document.querySelector('.startup-shell');
      const circle = document.querySelector('.composer-circle');
      const editor = [...document.querySelectorAll('[contenteditable="true"]')].some((node) => {
        const box = node.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      });
      return { startupShell: Boolean(shell), composer: Boolean(circle) || editor, text: (document.body.innerText || '').trim().slice(0, 80) };
    })()`);
    if (!state_.startupShell && state_.composer) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (state_.startupShell || !state_.composer) {
    const diagnostics = await browser.diagnostics();
    await browser.shot('dev-graph-failed.png');
    throw new Error(
      `the dev module graph did not reach a page: startupShell=${state_.startupShell} composer=${state_.composer} text=${JSON.stringify(state_.text)}\n` +
        `console problems:\n${(diagnostics.problems ?? []).join('\n') || 'none recorded'}`,
    );
  }
  await browser.shot('dev-graph-page.png');
  console.log(
    JSON.stringify({
      step: 'dev-graph-renders',
      composer: state_.composer,
      text: redact(state_.text),
    }),
  );
} finally {
  await browser?.close?.();
  await vite.close();
  await new Promise((resolve) => server.close(resolve));
}

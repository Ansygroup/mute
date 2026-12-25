#!/usr/bin/env node
// Does each page finish loading, and if not, which one and after how long?
//
// The acceptance walk opens chat and shoots screens; when a page hangs there it surfaces as a
// Driver timeout with no page name in it, and the job that dies cannot say which screen it died
// on. This asks the narrower question per page: navigate, and either the navigation settles or it
// does not, with the page's own name and the elapsed time.
//
// It asserts nothing about what the page shows: not a snapshot, not a selector, not a word of copy.
// A page that renders the wrong thing and finishes is green here on purpose, because the one thing
// This check owns is whether the document navigation completes inside a bound.
//
// Run it against an app that is already serving the built UI and has a log carrying the access key:
//   FIRST_RUN_ORIGIN=http://127.0.0.1:4310 FIRST_RUN_LOG=mute.log node scripts/pages-settle.mjs
// The job that runs first-run-chat-acceptance.mjs has both and can run this after it.
//
// What ran where it was written (2026-12-23): the red paths, against servers, not against the app.
// With the origin on a closed port all four navigations "settled" in under 200ms, which is why the
// Script-tag check below exists; with a server that accepts connections and never answers, each
// Page reported "did not settle within 3000ms" and the process exited 1. Both were run here.
// What did not run: the app itself. That sandbox had Node 22 against this package's engines field
// of >=24.21.0, a psql client with no server binary and nothing listening on 5432, and no installed
// Dependencies, so neither the app nor its database could start there. The green path is the job's
// To prove; this file has never seen a page it was meant to pass.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { accessKeyFrom, openBrowser, redactor } from './lib/browser-driver.mjs';

const origin = process.env.FIRST_RUN_ORIGIN ?? 'http://127.0.0.1:4310';
const logPath = process.env.FIRST_RUN_LOG ?? 'mute.log';
const outDir =
  process.env.PAGES_SETTLE_OUT ?? path.join(process.env.TMPDIR ?? '/tmp', 'pages-settle');
// The bound the acceptance job's navigation met when it died at thirty seconds. A page that needs
// Longer than this on a quiet runner is the finding, not a threshold to raise.
const budget = Number(process.env.PAGES_SETTLE_MS ?? 30_000);
const pages = (process.env.PAGES_SETTLE_PAGES ?? 'tasks,settings,memory')
  .split(',')
  .map((page) => page.trim())
  .filter(Boolean);

const key = accessKeyFrom(logPath);
const { redact, carries } = redactor(key);
mkdirSync(outDir, { recursive: true });
const browser = await openBrowser({ outDir, redact, carries });
const results = [];

// The app shell first, so each page below is a route change in a loaded app rather than a cold
// Document request repeated three times: a cold first paint that fails says nothing about /memory.
async function settle(page, url) {
  const started = Date.now();
  try {
    await Promise.race([
      browser.navigate(url),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`did not settle within ${budget}ms`)), budget),
      ),
    ]);
    // A refused connection still commits a document and reaches readyState complete, so a settle
    // On its own passes against a server that is not there. Measured while writing this file: with
    // The origin pointing at a closed port, all four navigations settled in under 200ms. The app's
    // Document always carries the script that boots it; Chrome's error page carries none.
    if (!(await browser.evaluate("Boolean(document.querySelector('script[src]'))")))
      throw new Error('the document that loaded is not the app: it has no script to boot it');
    results.push({ page, settled: true, ms: Date.now() - started });
  } catch (error) {
    // The driver answers on one socket, so a navigation the browser never acknowledges leaves
    // Every later command waiting behind it: asking for diagnostics after the timeout hung this
    // Script for ninety seconds against a server that accepts connections and never answers.
    // The record is worth having only if it cannot hang, so it gets its own short budget.
    // The number reported is when the navigation gave up, not when the record came back.
    const ms = Date.now() - started;
    const seen = await Promise.race([
      browser.diagnostics().catch(() => ({})),
      new Promise((resolve) => setTimeout(() => resolve({}), 2_000)),
    ]);
    results.push({
      page,
      settled: false,
      ms,
      error: redact(String(error?.message ?? error)),
      readyState: seen.readyState,
      step: seen.step,
      // The browser's own record of what was in flight when it gave up: a request that never left,
      // A console error, or nothing at all, which is itself the answer. Page markup and inline
      // Images are left out: the question is which page and how long, not what it drew.
      console: (seen.console ?? []).slice(-5),
      network: (seen.network ?? [])
        .filter((entry) => !String(entry.url).startsWith('data:'))
        .slice(-8),
    });
  }
  console.log(JSON.stringify(results.at(-1)));
}

try {
  await settle('shell', `${origin}/#access=${key}`);
  for (const page of pages) await settle(page, `${origin}/${page}#access=${key}`);
} finally {
  // The same stuck socket can hold the close, so the exit does not wait on it.
  await Promise.race([
    Promise.resolve(browser.close()).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 2_000)),
  ]);
}

const stuck = results.filter((result) => !result.settled);
if (stuck.length) {
  console.error(
    `${stuck.length} of ${results.length} page(s) did not settle: ${stuck
      .map((result) => `${result.page} after ${result.ms}ms`)
      .join(', ')}`,
  );
  process.exit(1);
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEV_BUNDLER_IGNORED, devBundlerEnabled } from '../src/server/dev-bundler.ts';

/*
 * The Vite dev server watches the whole project tree: one fs.watch per file, 2,664 of them in a
 * runner checkout (measure run 48066002482). Those handles live inside the server process and
 * look like a leak in any profile, so the bundler must start only for a developer running
 * `pnpm dev`, never because NODE_ENV merely differs from 'production'. A bare
 * `tsx src/server/index.ts` is a server, not a development session.
 */

test('the dev bundler is on only in development mode on a developer machine', () => {
  assert.equal(devBundlerEnabled({ developmentMode: true, desktopMode: false }), true);
  assert.equal(devBundlerEnabled({ developmentMode: false, desktopMode: false }), false);
  assert.equal(devBundlerEnabled({ developmentMode: true, desktopMode: true }), false);
  assert.equal(devBundlerEnabled({ developmentMode: false, desktopMode: true }), false);
});

test('the server starts Vite only behind that gate', () => {
  const source = readFileSync(new URL('../src/server/index.ts', import.meta.url), 'utf8');
  assert.match(source, /if \(devBundlerEnabled\(/);
  assert.doesNotMatch(
    source,
    /NODE_ENV !== 'production'\) \{\n  const \{ createServer \} = await import\('vite'\)/,
  );
});

test('the dev bundler watches the app, not the whole repository', () => {
  const ignored = DEV_BUNDLER_IGNORED.join(' ');
  for (const tree of [
    '**/node_modules/**',
    '**/.git/**',
    '**/tests/**',
    '**/docs/**',
    '**/measure/**',
    '**/scripts/**',
    '**/.github/**',
    '**/desktop/**',
    '**/src/server/**',
    '**/src/runtime/**',
  ])
    assert.ok(ignored.includes(tree), `${tree} must be ignored`);
  // The SPA imports src/web and src/shared, so neither may be ignored.
  assert.ok(!ignored.includes('src/web'));
  assert.ok(!ignored.includes('src/shared'));
});

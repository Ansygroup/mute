import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/*
 * A number with no expectation beside it cannot be read: 1,209 file watchers is normal for a
 * bundler and a defect in a server. The measure job now runs both modes, and this file holds
 * the line each one must stay under. Production must open no watcher at all: the Vite dev
 * server is the only thing that ever did, and it belongs to development.
 */
const baselines = JSON.parse(
  readFileSync(new URL('../.github/measure/baselines.json', import.meta.url), 'utf8'),
) as Record<string, { fs_event_max: number; libuv_handles_max: number }>;

test('production is allowed no file watchers and development is allowed its bundler', () => {
  assert.equal(baselines.production?.fs_event_max, 0);
  assert.ok((baselines.production?.libuv_handles_max ?? 0) > 0);
  assert.ok((baselines.development?.fs_event_max ?? 0) > 0);
  assert.ok(
    (baselines.development?.fs_event_max ?? 0) < 2664,
    'the development baseline must be below the whole-tree count the bundler used to open',
  );
});

test('the measure script names the mode it measured and writes a row per mode', () => {
  const source = readFileSync(new URL('../.github/measure/run.sh', import.meta.url), 'utf8');
  assert.match(source, /export NODE_ENV="\$mode"/);
  assert.match(source, /numbers-\$mode\.json/);
  assert.match(source, /baselines\.json/);
});

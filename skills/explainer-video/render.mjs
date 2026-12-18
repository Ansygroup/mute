#!/usr/bin/env node
// A render as a job, not as a turn.
//
// The upstream renderer takes minutes per clip, so this wrapper keeps a status file the caller can
// poll: queued, then running, then done or failed. It measures the render and prints seconds of
// wall clock per second of finished video, which is the only number that decides whether a request
// is a chat answer or a background job.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = join(here, 'engine', 'core', 'render', 'render-video.mjs');

const arg = (flag, fallback) => {
  const at = process.argv.indexOf(flag);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
};

const style = arg('--style', 'globe');
const seconds = Number(arg('--seconds', '4'));
const outDir = resolve(arg('--out', '/tmp/explainer-video'));
const stylePath = style === 'globe' ? join(here, 'engine', 'styles-globe') : resolve(style);
const clip = join(outDir, 'clip.mp4');
const statusPath = join(outDir, 'status.json');

mkdirSync(outDir, { recursive: true });
const write = (state) => writeFileSync(statusPath, JSON.stringify(state, null, 2));

const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium']
  .filter(Boolean)
  .find((path) => existsSync(path));
if (!chrome) {
  write({ state: 'failed', reason: 'no Chromium found: set CHROME_PATH or install google-chrome' });
  console.error('no Chromium found: set CHROME_PATH or install google-chrome');
  process.exit(1);
}
if (!existsSync(engine)) {
  write({ state: 'failed', reason: `the vendored renderer is missing at ${engine}` });
  console.error(`the vendored renderer is missing at ${engine}`);
  process.exit(1);
}

write({ state: 'queued', style, seconds, out: clip, at: new Date().toISOString() });
const startedAt = Date.now();
const child = spawn(
  process.execPath,
  [engine, stylePath, '--duration', String(seconds), '--fps', '30', '--out', clip],
  { env: { ...process.env, CHROME_PATH: chrome }, stdio: ['ignore', 'pipe', 'pipe'] },
);
write({ state: 'running', style, seconds, out: clip, startedAt: new Date().toISOString() });

let output = '';
child.stdout.on('data', (chunk) => (output += chunk));
child.stderr.on('data', (chunk) => (output += chunk));
child.on('close', (code) => {
  const elapsedMs = Date.now() - startedAt;
  if (code !== 0) {
    write({ state: 'failed', code, elapsedMs, output: output.slice(-4000) });
    console.error(`render failed after ${(elapsedMs / 1000).toFixed(1)}s:\n${output.slice(-2000)}`);
    process.exit(code ?? 1);
  }
  const perSecond = elapsedMs / 1000 / seconds;
  write({
    state: 'done',
    style,
    seconds,
    elapsedMs,
    secondsPerSecondOfVideo: Number(perSecond.toFixed(2)),
    secondsPerMinuteOfVideo: Number((perSecond * 60).toFixed(0)),
    out: clip,
    finishedAt: new Date().toISOString(),
  });
  console.log(
    `render done: ${seconds.toFixed(3)}s of video in ${(elapsedMs / 1000).toFixed(3)}s ` +
      `(${perSecond.toFixed(1)}s per second, ${(perSecond * 60).toFixed(0)}s per minute), ${clip}`,
  );
});

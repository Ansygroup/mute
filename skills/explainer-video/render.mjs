#!/usr/bin/env node
// A render as a job, not as a turn.
//
// The upstream renderer takes minutes per clip, so this wrapper keeps a status file the caller can
// poll: queued, then running, then done or failed. It measures the render and prints seconds of
// wall clock per second of finished video, which is the only number that decides whether a request
// is a chat answer or a background job.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = join(here, 'engine', 'core', 'render', 'render-video.mjs');

const arg = (flag, fallback) => {
  const at = process.argv.indexOf(flag);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
};

const style = arg('--style', 'globe');
const workers = Math.max(1, Number(arg('--workers', '1')));
// png is the lossless master; jpeg q95 is the default because the screenshot, not the draw, is
// What a frame costs.
const capture = arg('--capture', 'jpeg');
const quality = Number(arg('--quality', '95'));
const reuseStatic = process.argv.includes('--reuse-static');
const seconds = Number(arg('--seconds', '4'));
const outDir = resolve(arg('--out', '/tmp/explainer-video'));
const stylePath = style === 'globe' ? join(here, 'engine', 'styles-globe') : resolve(style);
const clip = join(outDir, 'clip.mp4');
const statusPath = join(outDir, 'status.json');

mkdirSync(outDir, { recursive: true });
const write = (state) => writeFileSync(statusPath, JSON.stringify(state, null, 2));

// The style page imports three from /node_modules/three/build/three.module.js, served relative to
// The engine directory. Our copy lives inside a repo that installs three at its root, so the engine
// Gets a link to the repo's node_modules instead of a second copy of the same package.
const engineModules = join(here, 'engine', 'node_modules');
const repoModules = resolve(here, '..', '..', 'node_modules');
if (!existsSync(engineModules) && existsSync(join(repoModules, 'three'))) {
  symlinkSync(repoModules, engineModules, 'dir');
}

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

write({ state: 'queued', style, seconds, out: clip, workers, at: new Date().toISOString() });
const startedAt = Date.now();

// Sharding uses the module's own startTime and duration, so engine/ stays exactly as upstream wrote
// It and a re-vendor is still a copy. Each worker renders its slice into a segment and ffmpeg joins
// Them; frames stay a pure function of t, so the slices cut together without a seam.
if (workers > 1) {
  const { renderExplainer } = await import('./engine/core/render/render-video.mjs');
  write({
    state: 'running',
    style,
    seconds,
    out: clip,
    workers,
    startedAt: new Date().toISOString(),
  });
  const slice = seconds / workers;
  const segments = Array.from({ length: workers }, (_, at) => join(outDir, `segment-${at}.mp4`));
  try {
    await Promise.all(
      segments.map((segment, at) =>
        renderExplainer({
          target: stylePath,
          aspect: '16:9',
          fps: 30,
          duration: slice,
          startTime: at * slice,
          captureFormat: capture,
          captureQuality: quality,
          outMp4: segment,
        }),
      ),
    );
    const list = join(outDir, 'segments.txt');
    writeFileSync(list, segments.map((segment) => `file '${segment}'`).join('\n'));
    await new Promise((resolve, reject) => {
      const joinSegments = spawn('ffmpeg', [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        list,
        '-c',
        'copy',
        clip,
      ]);
      joinSegments.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(`concat failed: ${code}`)),
      );
    });
    const elapsedMs = Date.now() - startedAt;
    const perSecond = elapsedMs / 1000 / seconds;
    write({
      state: 'done',
      style,
      seconds,
      workers,
      elapsedMs,
      secondsPerSecondOfVideo: Number(perSecond.toFixed(2)),
      secondsPerMinuteOfVideo: Number((perSecond * 60).toFixed(0)),
      out: clip,
      finishedAt: new Date().toISOString(),
    });
    console.log(
      `render done: ${seconds.toFixed(3)}s of video in ${(elapsedMs / 1000).toFixed(3)}s ` +
        `with ${workers} workers (${perSecond.toFixed(1)}s per second, ${(perSecond * 60).toFixed(0)}s per minute), ${clip}`,
    );
    process.exit(0);
  } catch (error) {
    write({ state: 'failed', reason: String(error), workers });
    console.error(`render failed: ${error}`);
    process.exit(1);
  }
}
const child = spawn(
  process.execPath,
  [
    engine,
    stylePath,
    '--duration',
    String(seconds),
    '--fps',
    '30',
    '--capture',
    capture,
    '--quality',
    String(quality),
    ...(reuseStatic ? ['--reuse-static'] : []),
    '--out',
    clip,
  ],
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
  // Frames captured against frames reused: a static scene should show a large reuse count, and a
  // Scene that moves every frame shows zero, which is the honest answer for that scene.
  let stats = {};
  try {
    const line = output
      .split('\n')
      .reverse()
      .find((row) => row.trim().startsWith('{') && row.includes('framesCaptured'));
    if (line) {
      const parsed = JSON.parse(line);
      stats = { framesCaptured: parsed.framesCaptured, framesReused: parsed.framesReused };
    }
  } catch {
    stats = {};
  }
  write({
    state: 'done',
    style,
    seconds,
    elapsedMs,
    ...stats,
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

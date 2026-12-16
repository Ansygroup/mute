#!/usr/bin/env node
/*
 * The desktop hand, checked against the real binary and a real X11 window.
 *
 * This is a script rather than a test on purpose. The suite has a ceiling on skipped tests and
 * this one needs two things CI does not have: a DeskDive built from source, and a display. A
 * test that skips every run would spend the ceiling to prove nothing.
 *
 * Run it where both exist, through tsx because it imports the TypeScript session:
 *   DESKDIVE_BINARY=/path/to/deskdive xvfb-run -a node_modules/.bin/tsx scripts/check-desktop-hand.mjs
 *
 * It fails, non-zero, if the binary does not answer initialize, does not list its six tools, or
 * if the window never receives the click.
 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { DeskDiveSession } from '../src/providers/deskdive/session.ts';

const run = promisify(execFile);
const binary = process.env.DESKDIVE_BINARY;
const expected = [
  'desktop_observe',
  'desktop_act',
  'overlay_annotate',
  'session_status',
  'session_resume',
  'session_stop',
];

const fail = (message) => {
  console.error(`FAILED: ${message}`);
  process.exit(1);
};

if (!binary) fail('set DESKDIVE_BINARY to a DeskDive built from source');
if (!process.env.DISPLAY) fail('set DISPLAY, or run under xvfb-run -a');

const session = new DeskDiveSession({ binary, callTimeoutMs: 15_000 });
const tools = (await session.start()).map((tool) => tool.name);
if (JSON.stringify(tools) !== JSON.stringify(expected))
  fail(`tools/list answered ${JSON.stringify(tools)}, expected ${JSON.stringify(expected)}`);
console.log(`initialize and tools/list: ${tools.length} tools, as expected`);

const observed = await session.call('desktop_observe', {});
if (!Array.isArray(observed?.content)) fail('desktop_observe did not answer with a content array');
console.log('desktop_observe: content array');

const window = spawn('xev', ['-geometry', '300x120+200+150', '-name', 'muteclick'], {
  stdio: ['ignore', 'pipe', 'ignore'],
});
let seen = '';
window.stdout.setEncoding('utf8');
window.stdout.on('data', (chunk) => (seen += chunk));

try {
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  const geometry = await run('xdotool', [
    'search',
    '--name',
    'muteclick',
    'getwindowgeometry',
    '--shell',
  ]);
  const field = (name) => Number(new RegExp(`${name}=(-?\\d+)`).exec(geometry.stdout)?.[1] ?? '0');
  const [screenWidth, screenHeight] = (await run('xdotool', ['getdisplaygeometry'])).stdout
    .trim()
    .split(/\s+/)
    .map(Number);
  const x = (field('X') + field('WIDTH') / 2) / screenWidth;
  const y = (field('Y') + field('HEIGHT') / 2) / screenHeight;
  console.log(
    `window at ${field('X')},${field('Y')} ${field('WIDTH')}x${field('HEIGHT')} on ${screenWidth}x${screenHeight}; clicking ${x.toFixed(4)},${y.toFixed(4)}`,
  );

  const answer = await session.call('desktop_act', {
    action: {
      click: {
        target: { point: { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) } },
        button: 'left',
        count: 1,
      },
    },
  });
  console.log(`desktop_act: ${JSON.stringify(answer?.content?.[0]?.text ?? answer).slice(0, 160)}`);
  await new Promise((resolve) => setTimeout(resolve, 500));
  if (!seen.includes('ButtonPress')) fail('the window never received the click');
  console.log('the window received ButtonPress');
} finally {
  window.kill();
  await session.stop();
  console.log(`child gone: ${session.running === false}`);
}

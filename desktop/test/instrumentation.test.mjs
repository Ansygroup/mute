import assert from 'node:assert/strict';
import test from 'node:test';
import { createStepper, wrapIpcHandle } from '../main/instrumentation.mjs';

const clock = () => Date.now();

test('a stepper writes the same shape as the ready path, with one origin per region', () => {
  const lines = [];
  const step = createStepper((line) => lines.push(line), clock() - 5);
  step('images.workspace', 'begin');
  step('status', 'entry', 'stage=browser message="Preparing your browser…"');
  step('images.workspace', 'end');
  assert.equal(lines.length, 3);
  for (const line of lines) assert.match(line, /^step=\S+ edge=\S+( .+)? ms=\d+$/);
  assert.match(lines[0], /^step=images\.workspace edge=begin ms=\d+$/);
  assert.match(
    lines[1],
    /^step=status edge=entry stage=browser message="Preparing your browser…" ms=\d+$/,
  );
  assert.ok(Number(lines[0].split('ms=')[1]) >= 5, 'ms is measured from the region origin');
});

test('a region with no writer writes nothing and does not throw', () => {
  const step = createStepper(undefined);
  assert.equal(step('anything', 'begin'), undefined);
});

function fakeIpcMain() {
  const handlers = new Map();
  return { handlers, handle: (channel, listener) => handlers.set(channel, listener) };
}

test('input arrival is recorded by channel before the handler runs, and never by payload', async () => {
  const lines = [];
  const ipcMain = fakeIpcMain();
  wrapIpcHandle(ipcMain, (line) => lines.push(line));
  ipcMain.handle('mute:composer:send', async (event, payload) => {
    lines.push(`handler ran with ${payload.text}`);
    return 'sent';
  });
  const listener = ipcMain.handlers.get('mute:composer:send');
  assert.equal(typeof listener, 'function', 'every channel registered after the wrap is covered');
  const value = await listener({}, { text: 'a private sentence' });
  assert.equal(value, 'sent', 'the handler’s answer still reaches the renderer');
  assert.deepEqual(
    lines.map((line) => line.replace(/ ms=\d+$/, '')),
    [
      'step=input edge=arrived channel=mute:composer:send',
      'handler ran with a private sentence',
      'step=input edge=served channel=mute:composer:send',
    ],
    'arrival is written before the handler, serving after it, and in that order',
  );
  assert.ok(
    !lines.slice(0, 1).join(' ').includes('private sentence'),
    'the mark carries the channel and not the person’s payload',
  );
});

test('a handler that fails is recorded as an error and still rejects', async () => {
  const lines = [];
  const ipcMain = fakeIpcMain();
  wrapIpcHandle(ipcMain, (line) => lines.push(line));
  ipcMain.handle('mute:fail', async () => {
    throw new Error('handler failed');
  });
  await assert.rejects(() => ipcMain.handlers.get('mute:fail')({}), /handler failed/);
  assert.deepEqual(
    lines.map((line) => line.replace(/ ms=\d+$/, '')),
    ['step=input edge=arrived channel=mute:fail', 'step=input edge=error channel=mute:fail'],
    'the arrival and the failure are both on disk, and no served mark claims it finished',
  );
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createLocalVoiceProvider } from '../src/providers/local-voice/index.ts';

function wavBytes(samples: number[], rate = 16000) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  bytes.set(Buffer.from('RIFF'), 0);
  view.setUint32(4, bytes.length - 8, true);
  bytes.set(Buffer.from('WAVEfmt '), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set(Buffer.from('data'), 36);
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, s, true));
  return bytes;
}

/** One second of a tone loud enough to sit above the silence gate. */
function speechWav(seconds = 1, rate = 16000) {
  const samples = Array.from({ length: Math.round(rate * seconds) }, (_, index) =>
    Math.round(9800 * Math.sin((2 * Math.PI * 220 * index) / rate)),
  );
  return wavBytes(samples, rate);
}

/** One second of near-silence. */
function silentWav(seconds = 1, rate = 16000) {
  const samples = Array.from({ length: Math.round(rate * seconds) }, (_, index) =>
    index % 2 === 0 ? 12 : -12,
  );
  return wavBytes(samples, rate);
}

test('local voice provider transcribes and synthesizes via configured binaries', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mute-local-voice-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const piper = join(root, 'piper');
  const whisper = join(root, 'whisper-cli');
  const model = join(root, 'model.bin');
  const voice = join(root, 'voice.onnx');
  const wav = wavBytes([0, 1200, -1200, 0]);
  const wavB64 = Buffer.from(wav).toString('base64');
  await writeFile(
    piper,
    `#!/bin/sh\nout=""\nwhile [ $# -gt 0 ]; do [ "$1" = "--output_file" ] && out="$2"; shift; done\nprintf '%s' '${wavB64}' | base64 -d > "$out"\n`,
  );
  await writeFile(
    whisper,
    `#!/bin/sh\nout=""\nwhile [ $# -gt 0 ]; do [ "$1" = "--output-file" ] && out="$2"; shift; done\nprintf 'hello world' > "$out.txt"\n`,
  );
  await writeFile(model, 'x');
  await writeFile(voice, 'x');
  await chmod(piper, 0o755);
  await chmod(whisper, 0o755);

  const provider = createLocalVoiceProvider({
    whisperBin: whisper,
    whisperModel: model,
    piperBin: piper,
    piperVoice: voice,
  });
  assert.equal(provider.configured, true);
  assert.equal(provider.transcriptionConfigured, true);
  assert.equal(provider.defaultVoice, 'local:piper');
  assert.equal(provider.voices?.length, 1);
  const audio = await provider.synthesize('hello');
  assert.equal(audio.mimeType, 'audio/wav');
  assert.ok(audio.bytes.length > 44);
  // A real note is a second of speech above the silence gate, not four samples.
  const text = await provider.transcribe!({
    bytes: speechWav(),
    mimeType: 'audio/wav',
    name: 'a.wav',
  });
  assert.equal(text, 'hello world');
  // Silence is refused before the recognizer is asked to invent a line.
  await assert.rejects(
    provider.transcribe!({ bytes: silentWav(), mimeType: 'audio/wav', name: 'b.wav' }),
    { message: /No speech was heard/ },
  );
});

test('local voice provider reports unconfigured without binaries', async () => {
  const provider = createLocalVoiceProvider({});
  assert.equal(provider.configured, false);
  assert.equal(provider.transcriptionConfigured, false);
  assert.deepEqual(provider.voices, []);
  await assert.rejects(provider.synthesize('hi'), { message: /MUTE_PIPER_BIN/ });
  await assert.rejects(
    provider.transcribe!({ bytes: wavBytes([1, 2]), mimeType: 'audio/wav', name: 'a.wav' }),
    { message: /MUTE_WHISPER_CPP_BIN/ },
  );
});

/** A local binary that records its own process id and then does not finish on its own. */
async function stallingPiper(root: string) {
  const piper = join(root, 'piper-stall');
  const voice = join(root, 'voice-stall.onnx');
  const pidFile = join(root, 'piper.pid');
  await writeFile(piper, `#!/bin/sh\necho $$ > ${pidFile}\nsleep 30\n`);
  await chmod(piper, 0o755);
  await writeFile(voice, 'x');
  return { piper, voice, pidFile };
}

async function waitForPid(pidFile: string) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (existsSync(pidFile)) return Number((await readFile(pidFile, 'utf8')).trim());
    await delay(10);
  }
  throw new Error('The local binary never started.');
}

test('a cancelled local run is killed before the promise settles', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mute-local-voice-cancel-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { piper, voice, pidFile } = await stallingPiper(root);
  const provider = createLocalVoiceProvider({ piperBin: piper, piperVoice: voice });
  const controller = new AbortController();
  const running = provider.synthesize('hello', controller.signal);
  const pid = await waitForPid(pidFile);
  controller.abort();
  await assert.rejects(running, (error: Error) => error.name === 'AbortError');
  // The reply settles only after the process is gone, so no callback outlives it.
  assert.throws(() => process.kill(pid, 0), /ESRCH/, `process ${pid} is still running`);
});

test('a local run past its timeout is killed the same way', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mute-local-voice-timeout-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { piper, voice, pidFile } = await stallingPiper(root);
  const provider = createLocalVoiceProvider({ piperBin: piper, piperVoice: voice, timeoutMs: 200 });
  const running = provider.synthesize('hello');
  const pid = await waitForPid(pidFile);
  await assert.rejects(running, { message: /took too long/ });
  assert.throws(() => process.kill(pid, 0), /ESRCH/, `process ${pid} is still running`);
});

test('a cancelled local run leaves no pipe of the killed process open', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mute-local-voice-pipes-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { piper, voice, pidFile } = await stallingPiper(root);
  const provider = createLocalVoiceProvider({ piperBin: piper, piperVoice: voice });
  const pipes = () => process.getActiveResourcesInfo().filter((name) => name === 'PipeWrap').length;
  const before = pipes();
  const controller = new AbortController();
  const running = provider.synthesize('hello', controller.signal);
  const pid = await waitForPid(pidFile);
  controller.abort();
  await assert.rejects(running, (error: Error) => error.name === 'AbortError');
  // The killed shell leaves a grandchild holding its pipes, so the run releases its own ends:
  // A pipe still open when the file ends is what the test runner trips over.
  assert.equal(pipes(), before, 'the killed process left a pipe open');
  assert.throws(() => process.kill(pid, 0), /ESRCH/, `process ${pid} is still running`);
});

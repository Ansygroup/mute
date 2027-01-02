import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  NoSpeechHeardError,
  SpeechProviderError,
  type GeneratedAudio,
  type LocalSpeechControls,
  type TranscriptionOptions,
  type SpeechProvider,
  type SpeechSynthesisOptions,
} from '../../ports/speech.ts';
import type { ProviderUsageEvent } from '../../ports/provider-usage.ts';
import { decodeLocalAudio } from '../pi/audio-decode.ts';
import { mergeTranscriptText } from '../../shared/live-transcription.ts';
import { speechChunks, trimSilence } from '../../shared/voice-audio.ts';
import { collapseRepetition } from './repetition.ts';
import {
  createLocalTranscriber,
  localTranscriptionSupported,
  transcriptionModelOnDisk,
} from './offline-stt.ts';

function run(
  command: string,
  args: string[],
  input: Uint8Array | undefined,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    let settled = false;
    // The failure that stopped the run, kept until the process itself has exited.
    let stopped: Error | undefined;
    // The reply is done with the process, so its pipes are released here: a killed shell can
    // Leave a grandchild holding them open, and a pipe still open at file teardown is what the
    // Runner trips over.
    const release = () => {
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    };
    const finish = (error: Error | null, out?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      release();
      if (error) reject(error);
      else resolve(out!);
    };
    // Stopping a run kills the process and settles on its own exit, so no callback outlives
    // The reply, and a child that spawned children of its own cannot hold the caller either.
    const stop = (error: Error) => {
      if (stopped) return;
      stopped = error;
      child.kill('SIGKILL');
      setTimeout(() => finish(stopped!), 2_000).unref();
    };
    const onAbort = () => stop(new DOMException('The operation was cancelled.', 'AbortError'));
    const timer = setTimeout(
      () => stop(new SpeechProviderError(`${command} took too long. Try a shorter input.`)),
      timeoutMs,
    );
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) return onAbort();
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    // A process that never started has no exit to wait for, so its error settles at once.
    child.once('error', (error) => {
      stopped ??= new SpeechProviderError(`${command} failed: ${error.message}`);
      finish(stopped);
    });
    // The child's own exit, which a killed process reports even while its pipes stay open.
    child.once('exit', () => {
      if (stopped) finish(stopped);
    });
    child.once('close', (code) => {
      if (stopped) return finish(stopped);
      if (code === 0) return finish(null, Buffer.concat(chunks));
      const detail =
        Buffer.concat(errors).toString('utf8').trim().split('\n').pop() ?? `exit ${code}`;
      finish(new SpeechProviderError(`${command} failed: ${detail}`));
    });
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

const sampleRate = 16_000;

async function joinChunks(
  samples: Float32Array,
  read: (chunk: Float32Array) => Promise<string>,
  signal?: AbortSignal,
): Promise<string> {
  let text = '';
  for (const chunk of speechChunks(samples, { sampleRate })) {
    signal?.throwIfAborted();
    const heard = collapseRepetition(await read(chunk));
    if (heard) text = [text, mergeTranscriptText(text, heard)].filter(Boolean).join(' ');
  }
  if (!text) throw new NoSpeechHeardError();
  return text;
}

export function createLocalVoiceProvider(options: {
  whisperBin?: string;
  whisperModel?: string;
  piperBin?: string;
  piperVoice?: string;
  piperVoices?: Record<string, { model: string; name: string; language: string }>;
  whisperLanguage?: string;
  automaticModelDirectory?: string;
  timeoutMs?: number;
  /** Threads the on-device decoder may use. Defaults to the machine's cores, capped at four. */
  numThreads?: number;
}): SpeechProvider & LocalSpeechControls {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const automatic =
    options.automaticModelDirectory && localTranscriptionSupported()
      ? createLocalTranscriber(options.automaticModelDirectory, timeoutMs, options.numThreads)
      : undefined;
  const voiceMap: Record<string, { model: string; name: string; language: string }> =
    options.piperVoices ??
    (options.piperVoice
      ? { piper: { model: options.piperVoice, name: 'Piper', language: '' } }
      : {});
  const whisperReady = () =>
    Boolean(
      options.whisperBin &&
      options.whisperModel &&
      existsSync(options.whisperBin) &&
      existsSync(options.whisperModel),
    );
  const manualWhisper = Boolean(options.whisperBin || options.whisperModel);
  const speechInputReady = () => (manualWhisper ? whisperReady() : Boolean(automatic));
  const piperReady = () =>
    Boolean(
      options.piperBin &&
      existsSync(options.piperBin) &&
      Object.values(voiceMap).some((voice) => existsSync(voice.model)),
    );
  const availableVoices = () =>
    Object.entries(voiceMap)
      .filter(([, voice]) => existsSync(voice.model))
      .map(([id, voice]) => ({
        id: `local:${id}`,
        name: voice.name,
        description: voice.language || 'Local voice',
        engine: 'Local' as const,
        language: voice.language || undefined,
        source: 'local' as const,
      }));

  return {
    id: 'local',
    get configured() {
      return piperReady();
    },
    get transcriptionConfigured() {
      return speechInputReady();
    },
    /* The on-device recogniser is exactly what "remote" is not: it needs the model on disk, so a
     * prepare is always the right answer for it. */
    remoteTranscriptionConfigured: false,
    get voices() {
      return availableVoices();
    },
    get defaultVoice() {
      return availableVoices()[0]?.id;
    },
    async synthesize(
      text: string,
      signal?: AbortSignal,
      _report?: (usage: ProviderUsageEvent) => void,
      _options?: SpeechSynthesisOptions,
    ): Promise<GeneratedAudio> {
      if (!piperReady())
        throw new SpeechProviderError(
          'Local speech is not set up. Set MUTE_PIPER_BIN and MUTE_PIPER_VOICE to a piper binary and voice model.',
        );
      const wanted = _options?.voice?.startsWith('local:') ? _options.voice.slice(6) : undefined;
      const voice = (wanted && voiceMap[wanted]) || Object.values(voiceMap)[0];
      if (!voice || !existsSync(voice.model))
        throw new SpeechProviderError('That local voice is not installed.');
      const root = await mkdtemp(join(tmpdir(), 'mute-piper-'));
      try {
        const out = join(root, 'speech.wav');
        await run(
          options.piperBin!,
          ['--model', voice.model, '--output_file', out],
          new TextEncoder().encode(text),
          signal,
          timeoutMs,
        );
        const bytes = await readFile(out);
        if (!bytes.length) throw new SpeechProviderError('The local voice produced no audio.');
        return { bytes, mimeType: 'audio/wav', fileName: 'speech.wav' };
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    async transcribe(
      audio: { bytes: Uint8Array; mimeType: string; name: string },
      signal?: AbortSignal,
      _report?: (usage: ProviderUsageEvent) => void,
      request?: TranscriptionOptions,
    ): Promise<string> {
      signal?.throwIfAborted();
      if (!speechInputReady())
        throw new SpeechProviderError(
          'Local transcription is not set up. Set MUTE_WHISPER_CPP_BIN and MUTE_WHISPER_MODEL to a whisper.cpp binary and model.',
        );
      const samples = await decodeLocalAudio(audio.bytes, audio.mimeType).catch((error) => {
        if (error instanceof Error && error.message === 'silence') throw new NoSpeechHeardError();
        throw error;
      });
      const trimmed = trimSilence(samples, sampleRate);
      if (!trimmed.heard) throw new NoSpeechHeardError();
      const language = request?.language ?? options.whisperLanguage;
      if (!manualWhisper && automatic) {
        return joinChunks(
          trimmed.samples,
          (chunk) => automatic.decode(chunk, language, signal),
          signal,
        );
      }
      let counter = 0;
      const root = await mkdtemp(join(tmpdir(), 'mute-whisper-'));
      try {
        const read = async (chunk: Float32Array): Promise<string> => {
          const wav = join(root, `chunk-${counter}.wav`);
          counter += 1;
          const bytes = new Uint8Array(44 + chunk.length * 2);
          const view = new DataView(bytes.buffer);
          bytes.set(Buffer.from('RIFF'), 0);
          view.setUint32(4, bytes.length - 8, true);
          bytes.set(Buffer.from('WAVEfmt '), 8);
          view.setUint32(16, 16, true);
          view.setUint16(20, 1, true);
          view.setUint16(22, 1, true);
          view.setUint32(24, sampleRate, true);
          view.setUint32(28, sampleRate * 2, true);
          view.setUint16(32, 2, true);
          view.setUint16(34, 16, true);
          bytes.set(Buffer.from('data'), 36);
          view.setUint32(40, chunk.length * 2, true);
          for (let index = 0; index < chunk.length; index++)
            view.setInt16(
              44 + index * 2,
              Math.max(-32768, Math.min(32767, Math.round(chunk[index]! * 32768))),
              true,
            );
          await writeFile(wav, bytes);
          const args = [
            '--model',
            options.whisperModel!,
            '--file',
            wav,
            '--no-timestamps',
            '--output-txt',
            '--output-file',
            join(root, `out-${counter - 1}`),
          ];
          if (language) args.push('--language', language);
          await run(options.whisperBin!, args, undefined, signal, timeoutMs);
          return (await readFile(join(root, `out-${counter - 1}.txt`), 'utf8')).trim();
        };
        return await joinChunks(trimmed.samples, read, signal);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    prepare: () => Promise.resolve(),
    prepareTranscription: async (signal) => {
      /*
       * Which recogniser this build has, said on every prepare.
       *
       * On 2027-01-02 the route answered `[voice] prepare input status=200 ms=3` four times and the
       * status read afterwards was `not_downloaded`, and nothing in any log said why: the line below
       * was `if (manualWhisper || !automatic) return`, so a prepare for a recogniser this build does
       * not have resolved immediately, having done nothing, and the route reported it as a success.
       */
      console.info(
        `[voice] prepare branch=${manualWhisper ? 'manual-whisper' : automatic ? 'automatic' : 'none'}`,
      );
      if (manualWhisper || !automatic)
        /*
         * A prepare that cannot happen is a failure, and it says which one. The old `return` made it
         * indistinguishable from a download that started: the app waited four minutes for progress on
         * something that was never going to move, while the bar kept its resting hint.
         */
        throw new Error(
          manualWhisper
            ? 'This build transcribes with the whisper binary, so there is no on-device download to prepare.'
            : 'This build has no on-device recogniser, so there is no download to prepare.',
        );
      await automatic.prepare(signal);
    },
    status() {
      return { state: piperReady() ? ('ready' as const) : ('not_downloaded' as const) };
    },
    transcriptionStatus() {
      if (!manualWhisper && automatic) return automatic.status();
      return { state: whisperReady() ? 'ready' : 'not_downloaded' };
    },
    /*
     * The question the voice bar asks, answered from the engine and the disk.
     *
     * `transcriptionConfigured` above is true as soon as the engine object exists, which on a
     * keyless machine is before a byte of the 160 MB model has arrived - so the status route said
     * "ready" about a build that could not hear a word, and the person whose download had failed was
     * told the opposite. This answers three different things instead: loaded and answering, not
     * fetched yet (which is not a failure - it is the state that asks for the download), and a disk
     * that could not be read.
     */
    async transcriptionReadiness() {
      // A build given its own binary and model fetches nothing, so a missing file here is not a
      // download waiting to happen and must not be reported as one.
      if (manualWhisper) return whisperReady() ? ('ready' as const) : ('unavailable' as const);
      if (!automatic) return 'unavailable' as const;
      const state = automatic.status().state;
      if (state === 'ready') return 'ready' as const;
      if (state === 'downloading') return 'needs-model' as const;
      // It tried and could not start. That is a state the app knows, and the answer is no; the way
      // back is the prepare in voice settings, which replaces a damaged model.
      if (state === 'failed') return 'unavailable' as const;
      // Not loaded in this process. The model may still be on disk from an earlier run, which is
      // the case a fresh status read would otherwise call "not downloaded" and hide the control for.
      const disk = await transcriptionModelOnDisk(options.automaticModelDirectory ?? '');
      return disk === 'present'
        ? ('ready' as const)
        : disk === 'missing'
          ? ('needs-model' as const)
          : ('unknown' as const);
    },
    close: () => automatic?.close() ?? Promise.resolve(),
  };
}

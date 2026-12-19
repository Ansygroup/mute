// The hands-free loop: microphone frames in, spoken reply out.
//
// One clock drives everything. The VAD says when a turn started and ended; the
// Wake test says whether the turn was meant for the assistant; speech to text,
// The reply and the voice run in that order, and the first sentence of the reply
// Is spoken while the rest is still being generated.
//
// Frames arrive from a microphone source (see mic.ts), and speech to text runs off
// This thread (see stt-worker.mjs): a decoder that blocks the loop stalls the VAD,
// And a stalled VAD cannot hear the person start talking again.
import { SileroVad, FRAME_SAMPLES, FRAME_MS } from './silero.ts';
import { concat } from './wav.ts';
import type { Transcriber } from './stt-worker-client.ts';
import { matchWake, type WakeMatch } from './wake.ts';
import type { Tts } from './tts.ts';

export interface LoopOptions {
  vadPath: string;
  stt: Transcriber;
  tts: Tts;
  /** Silence that closes a turn. 300 ms is the fast setting, 700 ms is Mute's gate today. */
  endSilenceMs?: number;
  /** Silence after which speech to text starts early, so it is done when the turn closes. */
  speculativeSilenceMs?: number;
  /** A turn only counts as a request when it starts with the wake word. */
  wakeRequired?: boolean;
  /**
   * The reply, as clauses: the first one is spoken while the rest is still being
   * written. A whole-message provider is wrapped by `wholeReply()`.
   */
  reply: (transcript: string, signal: AbortSignal) => AsyncIterable<string>;
  /** Called when the assistant starts and stops speaking, for barge-in wiring. */
  onSpeakingChange?: (speaking: boolean) => void;
}

export interface TurnReport {
  transcript: string;
  wake: WakeMatch;
  speechMs: number;
  /** Silence waited before the turn was declared over. */
  endSilenceMs: number;
  /** Milliseconds of speech to text that ran after the turn closed. */
  sttAfterEndMs: number;
  /** Milliseconds of speech to text that ran during the silence window. */
  sttSavedMs: number;
  /** When the transcript was ready, counted from the last word: silence + speech to text. */
  sttReadyMs: number;
  replyMs: number;
  ttsFirstChunkMs: number;
  /** The number the owner feels: silence he makes, to the first sound he hears. */
  firstAudioMs: number;
  replyText?: string;
  ttsChunks?: number;
}

export interface LoopRun {
  turns: TurnReport[];
  /** Wall time to process the whole stream, and the audio it contained. */
  wallMs: number;
  audioMs: number;
  /** Average milliseconds the VAD costs per 32 ms frame, and the frames it saw. */
  vadFrameMs: number;
  vadFrames: number;
  /** Longest the loop went without processing a frame, which is what a stall looks like. */
  maxFrameGapMs: number;
}

/** Run the loop over a recorded file, one VAD window at a time. */
export async function runLoop(audio: Float32Array, options: LoopOptions): Promise<LoopRun> {
  return runFrames(arrayFrames(audio), options);
}

async function* arrayFrames(audio: Float32Array): AsyncGenerator<Float32Array> {
  for (let offset = 0; offset + FRAME_SAMPLES <= audio.length; offset += FRAME_SAMPLES)
    yield audio.subarray(offset, offset + FRAME_SAMPLES);
}

/** Run the loop over any frame source: a file, a pipe, or a live microphone. */
export async function runFrames(
  frames: AsyncIterable<Float32Array>,
  options: LoopOptions,
): Promise<LoopRun> {
  const endSilenceMs = options.endSilenceMs ?? 300;
  const speculativeSilenceMs = options.speculativeSilenceMs ?? 120;
  const vad = new SileroVad(options.vadPath, { endSilenceMs });
  await vad.init();
  const turns: TurnReport[] = [];
  const started = performance.now();

  let speaking = false;
  let speechStartFrame = 0;
  let frameIndex = 0;
  let buffer: Float32Array[] = [];
  let silenceMs = 0;
  let pending: Promise<{ text: string; ms: number }> | undefined;
  let pendingResolved: { text: string; ms: number } | undefined;
  let pendingStale = false;
  let pendingAtSilenceMs = 0;
  let lastFrameAt = performance.now();
  let maxFrameGapMs = 0;

  for await (const chunk of frames) {
    const now = performance.now();
    maxFrameGapMs = Math.max(maxFrameGapMs, now - lastFrameAt);
    lastFrameAt = now;
    const frame = frameIndex;
    frameIndex += 1;
    const probability = await vad.probability(Float32Array.from(chunk));

    if (!speaking) {
      if (probability >= vad.threshold) {
        speaking = true;
        speechStartFrame = frame;
        buffer = [Float32Array.from(chunk)];
        silenceMs = 0;
        pending = undefined;
        pendingResolved = undefined;
        pendingStale = false;
      }
      continue;
    }

    buffer.push(Float32Array.from(chunk));
    if (probability < vad.negativeThreshold) silenceMs += FRAME_MS;
    else {
      // The person is still talking, so any early transcript is of half a sentence,
      // Whether it has landed yet or not.
      if (silenceMs > 0 && (pending || pendingResolved)) {
        pendingStale = true;
        pending = undefined;
        pendingResolved = undefined;
      }
      silenceMs = 0;
    }

    if (silenceMs >= speculativeSilenceMs && !pending && !pendingResolved) {
      pendingStale = false;
      pendingAtSilenceMs = silenceMs;
      pending = options.stt.transcribe(concat(buffer));
    }

    if (pending && !pendingResolved && !pendingStale) {
      // A settled promise is picked up on the next frame; this keeps the loop honest
      // About whether the early transcript landed before the turn closed.
      const settled = await Promise.race([pending, Promise.resolve(undefined)]);
      if (settled) pendingResolved = settled;
    }

    if (silenceMs < endSilenceMs) continue;

    // The turn is over.
    speaking = false;
    const speechMs = (frame - speechStartFrame + 1) * FRAME_MS;
    let transcript: string;
    let sttAfterEndMs = 0;
    let sttSavedMs = 0;
    let sttReadyMs = endSilenceMs;
    if (pendingResolved) {
      transcript = pendingResolved.text;
      sttSavedMs = pendingResolved.ms;
      // The early transcript started `pendingAtSilenceMs` into the silence and took
      // This long, so it was ready at that point on the clock the person feels.
      sttReadyMs = Math.max(endSilenceMs, pendingAtSilenceMs + pendingResolved.ms);
    } else if (pending && !pendingStale) {
      const waitedAt = performance.now();
      const result = await pending;
      sttAfterEndMs = performance.now() - waitedAt;
      transcript = result.text;
      sttSavedMs = Math.max(0, result.ms - sttAfterEndMs);
      sttReadyMs = endSilenceMs + sttAfterEndMs;
    } else {
      const result = await options.stt.transcribe(concat(buffer));
      sttAfterEndMs = result.ms;
      transcript = result.text;
      sttReadyMs = endSilenceMs + result.ms;
    }
    pending = undefined;
    pendingResolved = undefined;
    pendingStale = false;
    buffer = [];

    const wake = matchWake(transcript);
    const wanted = options.wakeRequired === false ? true : wake.heard;
    const report: TurnReport = {
      transcript,
      wake,
      speechMs,
      endSilenceMs,
      sttAfterEndMs,
      sttSavedMs,
      sttReadyMs,
      replyMs: 0,
      ttsFirstChunkMs: 0,
      firstAudioMs: sttReadyMs,
    };
    if (wanted) {
      const controller = new AbortController();
      const replyStarted = performance.now();
      let firstClauseMs = 0;
      let firstChunkMs = 0;
      let chunks = 0;
      const said: string[] = [];
      options.onSpeakingChange?.(true);
      for await (const clause of options.reply(transcript, controller.signal)) {
        if (!said.length) firstClauseMs = performance.now() - replyStarted;
        said.push(clause);
        const spoken = await options.tts.speak(clause);
        if (!chunks) firstChunkMs = spoken.firstChunkMs;
        chunks += spoken.chunks;
      }
      options.onSpeakingChange?.(false);
      report.replyMs = firstClauseMs;
      report.ttsFirstChunkMs = firstChunkMs;
      report.ttsChunks = chunks;
      report.replyText = said.join(' ');
      report.firstAudioMs = sttReadyMs + firstClauseMs + firstChunkMs;
    }
    turns.push(report);
  }

  return {
    turns,
    wallMs: performance.now() - started,
    audioMs: (frameIndex * FRAME_SAMPLES * 1000) / 16000,
    vadFrameMs: vad.frames ? vad.computeMs / vad.frames : 0,
    vadFrames: vad.frames,
    maxFrameGapMs,
  };
}

/** A provider that only answers with the whole message at once. */
export async function* wholeReply(text: string, delayMs = 0): AsyncGenerator<string> {
  if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
  yield text;
}

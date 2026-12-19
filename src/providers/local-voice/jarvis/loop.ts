// The hands-free loop: microphone frames in, spoken reply out.
//
// One clock drives everything. The VAD says when a turn started and ended; the
// wake test says whether the turn was meant for the assistant; speech to text,
// the reply and the voice run in that order, and the first sentence of the reply
// is spoken while the rest is still being generated.
import { SileroVad, FRAME_SAMPLES, FRAME_MS } from './silero.ts';
import { concat } from './wav.ts';
import type { Whisper } from './stt.ts';
import { matchWake, type WakeMatch } from './wake.ts';
import type { Tts } from './tts.ts';

export interface LoopOptions {
  vadPath: string;
  stt: Whisper;
  tts: Tts;
  /** Silence that closes a turn. 300 ms is the fast setting, 700 ms is Mute's gate today. */
  endSilenceMs?: number;
  /** Silence after which speech to text starts early, so it is done when the turn closes. */
  speculativeSilenceMs?: number;
  /** A turn only counts as a request when it starts with the wake word. */
  wakeRequired?: boolean;
  /** The reply, from the real assistant or a stand-in. */
  reply: (transcript: string, signal: AbortSignal) => Promise<string>;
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
  /** Wall time to process the whole file, and the audio it contained. */
  wallMs: number;
  audioMs: number;
  /** Average milliseconds the VAD costs per 32 ms frame, and the frames it saw. */
  vadFrameMs: number;
  vadFrames: number;
}

export async function runLoop(audio: Float32Array, options: LoopOptions): Promise<LoopRun> {
  const endSilenceMs = options.endSilenceMs ?? 300;
  const speculativeSilenceMs = options.speculativeSilenceMs ?? 120;
  const vad = new SileroVad(options.vadPath, { endSilenceMs });
  await vad.init();
  const turns: TurnReport[] = [];
  const started = performance.now();

  let speaking = false;
  let speechStartFrame = 0;
  let buffer: Float32Array[] = [];
  let silenceMs = 0;
  let pending: Promise<{ text: string; ms: number }> | undefined;
  let pendingResolved: { text: string; ms: number } | undefined;
  let pendingStale = false;
  let pendingAtSilenceMs = 0;

  const frames = Math.floor(audio.length / FRAME_SAMPLES);
  for (let frame = 0; frame < frames; frame += 1) {
    const chunk = audio.subarray(frame * FRAME_SAMPLES, (frame + 1) * FRAME_SAMPLES);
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
      // whether it has landed yet or not.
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
      const heard = concat(buffer);
      const run = options.stt.transcribe(heard);
      pending = Promise.resolve(run);
    }

    if (pending && !pendingResolved && !pendingStale) {
      // A resolved promise is picked up on the next frame; this keeps the loop honest
      // about whether the early transcript landed before the turn closed.
      const settled = await Promise.race([pending, Promise.resolve(undefined)]);
      if (settled) pendingResolved = settled;
    }

    if (silenceMs < endSilenceMs) continue;

    // The turn is over.
    speaking = false;
    const speechMs = (frame - speechStartFrame + 1) * FRAME_MS;
    const heard = concat(buffer);
    let transcript: string;
    let sttAfterEndMs = 0;
    let sttSavedMs = 0;
    let sttReadyMs = endSilenceMs;
    if (pendingResolved) {
      transcript = pendingResolved.text;
      sttSavedMs = pendingResolved.ms;
      // The early transcript started `pendingAtSilenceMs` into the silence and took
      // this long, so it was ready at that point on the clock the person feels.
      sttReadyMs = Math.max(endSilenceMs, pendingAtSilenceMs + pendingResolved.ms);
    } else if (pending && !pendingStale) {
      const waitedAt = performance.now();
      const result = await pending;
      sttAfterEndMs = performance.now() - waitedAt;
      transcript = result.text;
      sttSavedMs = Math.max(0, result.ms - sttAfterEndMs);
      sttReadyMs = endSilenceMs + sttAfterEndMs;
    } else {
      const result = options.stt.transcribe(heard);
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
      const replyText = await options.reply(transcript, controller.signal);
      report.replyMs = performance.now() - replyStarted;
      const spoken = await options.tts.speak(replyText);
      report.ttsFirstChunkMs = spoken.firstChunkMs;
      report.ttsChunks = spoken.chunks;
      report.replyText = replyText;
      report.firstAudioMs = sttReadyMs + report.replyMs + spoken.firstChunkMs;
    }
    turns.push(report);
  }

  return {
    turns,
    wallMs: performance.now() - started,
    audioMs: (frames * FRAME_SAMPLES * 1000) / 16000,
    vadFrameMs: vad.frames ? vad.computeMs / vad.frames : 0,
    vadFrames: vad.frames,
  };
}

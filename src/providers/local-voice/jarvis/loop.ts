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
import { mergeTranscriptText } from '../../../shared/live-transcription.ts';
import type { Tts } from './tts.ts';

export interface LoopOptions {
  vadPath: string;
  stt: Transcriber;
  tts: Tts;
  /** Silence that closes a short turn. */
  endSilenceMs?: number;
  /** Silence that closes a long one: a reader breathes, and a breath is not the end. */
  longEndSilenceMs?: number;
  /** How far the turn may stretch for an unfinished sentence, and by how much each time. */
  maxExtendMs?: number;
  extendByMs?: number;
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
  /**
   * Called with the text so far while the person is still talking, so the words appear
   * in front of him as he speaks instead of after he stops.
   */
  onPartial?: (text: string, atMs: number) => void;
  /** How often a partial transcript is refreshed, and how much audio it reads. */
  partialEveryMs?: number;
  partialWindowMs?: number;
  partialOverlapMs?: number;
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
  /** The reply was dropped because the person started talking again before any sound. */
  cancelled?: boolean;
  /** Live transcript bookkeeping: how many partials, when the first one appeared. */
  partials?: number;
  firstPartialMs?: number;
  /** Milliseconds spent decoding after the turn closed. */
  finalizeMs?: number;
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
  const shortWindowMs = options.endSilenceMs ?? 400;
  const longWindowMs = options.longEndSilenceMs ?? 800;
  const maxExtendMs = options.maxExtendMs ?? 1600;
  const extendByMs = options.extendByMs ?? 400;
  /** The window grows with the turn: a two-second request gets 400 ms, a twelve-second one 800. */
  const windowFor = (turnMs: number) => {
    const ramp = Math.max(0, Math.min(1, (turnMs - 3000) / 9000));
    return shortWindowMs + (longWindowMs - shortWindowMs) * ramp;
  };
  const speculativeSilenceMs = options.speculativeSilenceMs ?? 120;
  const vad = new SileroVad(options.vadPath, { endSilenceMs: shortWindowMs });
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
  let extensionMs = 0;
  // A reply that is being prepared: it may still be dropped if the person speaks again
  // Before the first sound, and then the new words join the same turn.
  let reply: { controller: AbortController; firstAudio: boolean; done: Promise<void> } | undefined;
  let lastBuffer: Float32Array[] = [];
  // Live text: the words decoded so far, refreshed while the person speaks.
  let committed = '';
  let partials = 0;
  let firstPartialMs: number | undefined;
  let decodedUntilMs = 0;
  let partialInFlight: Promise<void> | undefined;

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
        // Nothing has been heard yet, so a reply still being prepared is dropped and
        // The new words are added to the same turn rather than answered separately.
        const merging = Boolean(reply && !reply.firstAudio);
        if (reply && !reply.firstAudio) {
          reply.controller.abort();
          const report = turns.at(-1);
          if (report) report.cancelled = true;
          reply = undefined;
          buffer = [...lastBuffer, Float32Array.from(chunk)];
        } else {
          buffer = [Float32Array.from(chunk)];
        }
        silenceMs = 0;
        if (!merging) extensionMs = 0;
        if (!merging) {
          committed = '';
          partials = 0;
          firstPartialMs = undefined;
          decodedUntilMs = 0;
        }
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

    // Live text: while the person is still talking, decode the whole utterance so far and
    // Hand the newest text to the screen. A full window is used, not a slice: whisper
    // Needs context, and short slices come back as noise. The newest decode replaces the
    // Previous one, so the display never stutters.
    if (options.onPartial && !partialInFlight) {
      const spokenMs = (frame - speechStartFrame + 1) * FRAME_MS;
      if (spokenMs - decodedUntilMs >= (options.partialEveryMs ?? 1200)) {
        const audio = concat(buffer);
        decodedUntilMs = spokenMs;
        partialInFlight = options.stt
          .transcribe(audio)
          .then((result) => {
            if (!result.text) return;
            committed = result.text;
            partials += 1;
            firstPartialMs ??= spokenMs;
            options.onPartial?.(committed, spokenMs);
          })
          .finally(() => {
            partialInFlight = undefined;
          });
      }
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

    const turnMs = (frame - speechStartFrame + 1) * FRAME_MS;
    const windowMs = windowFor(turnMs) + extensionMs;
    if (silenceMs < windowMs) continue;

    // The window closed. If the sentence is still unfinished, a breath is not the end:
    // Read what has been heard so far and keep listening, up to a cap.
    if (extensionMs < maxExtendMs) {
      const heard = pendingResolved?.text ?? (await options.stt.transcribe(concat(buffer))).text;
      if (unfinished(heard)) {
        extensionMs += extendByMs;
        continue;
      }
    }

    // The turn is over.
    speaking = false;
    const speechMs = (frame - speechStartFrame + 1) * FRAME_MS;
    // Kept until the reply makes a sound: if the person speaks again first, these words
    // Are the start of the same turn.
    const turnAudio = concat(buffer);
    let transcript: string;
    let sttAfterEndMs = 0;
    let sttSavedMs = 0;
    let sttReadyMs = windowMs;
    if (pendingResolved) {
      transcript = pendingResolved.text;
      sttSavedMs = pendingResolved.ms;
      // The early transcript started `pendingAtSilenceMs` into the silence and took
      // This long, so it was ready at that point on the clock the person feels.
      sttReadyMs = Math.max(windowMs, pendingAtSilenceMs + pendingResolved.ms);
    } else if (pending && !pendingStale) {
      const waitedAt = performance.now();
      const result = await pending;
      sttAfterEndMs = performance.now() - waitedAt;
      transcript = result.text;
      sttSavedMs = Math.max(0, result.ms - sttAfterEndMs);
      sttReadyMs = windowMs + sttAfterEndMs;
    } else {
      const result = await options.stt.transcribe(turnAudio);
      sttAfterEndMs = result.ms;
      transcript = result.text;
      sttReadyMs = windowMs + result.ms;
    }
    // If live text already covers most of the turn, decode only the tail and merge, so
    // The words he already saw are the words that get answered.
    if (options.onPartial && partialInFlight) await partialInFlight;
    const finalizeStarted = performance.now();
    // The last partial is reused only when it covered the end of the utterance.
    if (options.onPartial && committed && speechMs - decodedUntilMs <= 200) {
      transcript = committed;
      sttReadyMs = windowMs + (performance.now() - finalizeStarted);
    }
    pending = undefined;
    pendingResolved = undefined;
    pendingStale = false;
    buffer = [];
    extensionMs = 0;

    const wake = matchWake(transcript);
    const wanted = options.wakeRequired === false ? true : wake.heard;
    const report: TurnReport = {
      transcript,
      wake,
      speechMs,
      endSilenceMs: Math.round(windowMs),
      sttAfterEndMs,
      sttSavedMs,
      sttReadyMs,
      replyMs: 0,
      ttsFirstChunkMs: 0,
      firstAudioMs: sttReadyMs,
      partials,
      firstPartialMs,
      finalizeMs: Math.round(performance.now() - finalizeStarted),
    };
    turns.push(report);
    lastBuffer = [turnAudio];
    if (wanted) {
      const controller = new AbortController();
      const replyStarted = performance.now();
      const state = { controller, firstAudio: false, done: Promise.resolve() };
      state.done = (async () => {
        let firstClauseMs = 0;
        let firstChunkMs = 0;
        let chunks = 0;
        const said: string[] = [];
        try {
          options.onSpeakingChange?.(true);
          for await (const clause of options.reply(transcript, controller.signal)) {
            if (controller.signal.aborted) return;
            if (!said.length) firstClauseMs = performance.now() - replyStarted;
            said.push(clause);
            const spoken = await options.tts.speak(clause);
            if (!chunks) {
              firstChunkMs = spoken.firstChunkMs;
              // From here the sound is out: speech from now on is a new turn, never a
              // Merge, because cutting him off mid-word is worse than a late answer.
              state.firstAudio = true;
            }
            chunks += spoken.chunks;
          }
          report.replyMs = firstClauseMs;
          report.ttsFirstChunkMs = firstChunkMs;
          report.ttsChunks = chunks;
          report.replyText = said.join(' ');
          report.firstAudioMs = sttReadyMs + firstClauseMs + firstChunkMs;
        } finally {
          options.onSpeakingChange?.(false);
        }
      })();
      reply = state;
    }
  }

  if (reply) await reply.done;

  return {
    turns,
    wallMs: performance.now() - started,
    audioMs: (frameIndex * FRAME_SAMPLES * 1000) / 16000,
    vadFrameMs: vad.frames ? vad.computeMs / vad.frames : 0,
    vadFrames: vad.frames,
    maxFrameGapMs,
  };
}

const comparable = (word: string) =>
  word
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}]+$/u, '');

/**
 * Two windows of the same audio are not transcribed identically, so an exact
 * suffix/prefix match (mergeTranscriptText) usually fails and the text stutters. This
 * looks for the best partial overlap instead and keeps the newer words after it.
 */
/** Append-only: each partial decodes exactly the audio since the last one. */
export function appendLive(previous: string, next: string): string {
  const before = previous.split(/\s+/).filter(Boolean);
  const after = next.split(/\s+/).filter(Boolean);
  if (!after.length) return previous.trim();
  if (!before.length) return after.join(' ');
  if (comparable(before.at(-1) ?? '') === comparable(after[0] ?? '')) after.shift();
  return [...before, ...after].join(' ');
}

export function mergeLive(previous: string, next: string): string {
  const before = previous.split(/\s+/).filter(Boolean);
  const after = next.split(/\s+/).filter(Boolean);
  if (!before.length) return next.trim();
  if (!after.length) return previous.trim();
  const tail = before.slice(-8).map(comparable);
  let best = { start: 0, size: 0 };
  for (let start = 0; start < Math.min(after.length, 10); start += 1) {
    let size = 0;
    while (
      size < tail.length &&
      start + size < after.length &&
      comparable(after[start + size]!) === tail[tail.length - 1 - size + size - size]
    ) {
      // Compare the run of `after` from `start` against the run ending at the tail.
      break;
    }
    // Walk the tail backwards from its end while `after` matches forward from `start`.
    let matched = 0;
    for (let offset = 0; offset < tail.length && start + offset < after.length; offset += 1) {
      if (tail[tail.length - 1 - offset] === comparable(after[start + offset]!)) matched += 1;
      else break;
    }
    if (matched > best.size) best = { start, size: matched };
  }
  if (best.size >= 2) return [...before, ...after.slice(best.start + best.size)].join(' ');
  if (best.size === 1) return [...before, ...after.slice(best.start + 1)].join(' ');
  return [...before, ...after].join(' ');
}

/**
 * A short tail can make the decoder invent something ("[music]", "(sad music)"). The
 * tail is only kept when it agrees with what the person already saw.
 */
function plausible(tail: string, committed: string): boolean {
  if (!committed) return true;
  if (/^[[(].*[\])]$/.test(tail.trim())) return false;
  const before = committed.toLowerCase().split(/\s+/).slice(-4);
  const after = tail.toLowerCase().split(/\s+/).slice(0, 4);
  return after.some((word) => before.includes(word));
}

/**
 * The words that mean a sentence is still going: a breath after "and" or "اللي" is a
 * breath in the middle of a thought, not the end of one.
 */
const DANGLING = new Set([
  'and',
  'but',
  'or',
  'so',
  'because',
  'which',
  'that',
  'with',
  'without',
  'to',
  'of',
  'in',
  'on',
  'at',
  'for',
  'from',
  'the',
  'a',
  'an',
  'is',
  'are',
  'was',
  'were',
  'as',
  'than',
  'then',
  'if',
  'when',
  'while',
  'his',
  'her',
  'their',
  'its',
  'my',
  'your',
  'و',
  'أو',
  'لكن',
  'لأن',
  'اللي',
  'إن',
  'أن',
  'مع',
  'في',
  'على',
  'من',
  'إلى',
  'عن',
  'ده',
  'دي',
  'ال',
  'كان',
  'كانت',
  'هو',
  'هي',
  'انا',
  'أنا',
]);

/** True when the transcript stops on a word that cannot end a sentence. */
export function unfinished(transcript: string): boolean {
  const words = transcript
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const last = words.at(-1);
  return last ? DANGLING.has(last) : false;
}

/** A provider that only answers with the whole message at once. */
export async function* wholeReply(text: string, delayMs = 0): AsyncGenerator<string> {
  if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
  yield text;
}

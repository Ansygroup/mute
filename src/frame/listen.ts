/* Listening without a button, inside the frame.

   Hold-to-talk has one control and no ambiguity: the person decides when the microphone
   matters. This is the other arrangement, the one the owner asked for - the microphone is
   already open, and a voice in the room decides when a turn begins and ends - so every
   decision here is one that used to be the owner's, and each is written to be read.

   The shape: one microphone stream for as long as the switch is on, cut into 32 ms frames,
   each frame asked of the speech detector, and ./gate.ts deciding when a turn opens and
   closes. A turn becomes one 16 kHz mono WAV and goes through the same session route the
   held circle uses, so what is heard is heard by the same recogniser and the rest of the
   app cannot tell the two apart.

   Two things this deliberately does not do:

   - It does not run on the server. A recogniser on the server hears the room wherever the
     server is, which for the hosted build is not the owner's room at all; the detector runs
     here, in the page, and only the words of a finished turn are sent.
   - It does not feed the reply's own audio to the detector. A reply that plays through the
     speakers is heard through them, and echo cancellation is asked for on the microphone so
     that the reply is not mistaken for the owner interrupting it.

   The pure parts - resampling, the WAV header, the frames a turn keeps - are exported so a
   test can hold them without a microphone, a model or a browser. */

import {
  gateClosed,
  gateDefaults,
  gateStep,
  type GateConfig,
  type GateEvent,
  type GateState,
} from './gate';

/** The microphone's own clock. 512 samples at 16 kHz is what the detector was trained on. */
export const listenDefaults = {
  sampleRate: 16_000,
  frameSamples: 512,
  /** What the detector decides a frame is. Below this a frame is silence. */
  threshold: 0.5,
  /** Audio kept from before the gate opened, so a turn does not begin mid-word. */
  prerollMs: 480,
  /** A turn longer than this is closed where it stands: an open microphone is not a tape. */
  maxTurnMs: 60_000,
  /** The detector, served by this app so nothing is fetched from anywhere else. */
  modelUrl: '/models/silero_vad.onnx',
  /** The file this build expects, and the hash that proves it is the file. */
  modelBytes: 643_854,
  modelSha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
} as const;

/** A frame of the detector's clock, in milliseconds: 32 ms at 16 kHz. */
export const listenFrameMs = (listenDefaults.frameSamples / listenDefaults.sampleRate) * 1000;

export { listenSwitchLine } from '../shared/speech';

/** The one line under the circle while the microphone is open and nobody has spoken yet. */
export const listenHint = 'Listening. Say something.';

/** What the page says when the microphone cannot be opened, or the detector is missing. */
export const listenBlockedLine =
  'The microphone is blocked, so Mute cannot listen. Allow the microphone for this site in your browser settings, then switch this on again.';
export const listenNoMicrophoneLine =
  'There is no microphone this browser can open, so Mute cannot listen.';
export const listenModelLine =
  'The speech detector is not on this machine, so Mute cannot listen without a button.';

export type ListenState = 'off' | 'starting' | 'listening' | 'blocked' | 'unavailable';

/** Why the microphone could not be opened, in the owner's words. */
export function listenError(cause: unknown): { state: ListenState; line: string } {
  const name = (cause as { name?: string } | undefined)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return { state: 'blocked', line: listenBlockedLine };
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return { state: 'unavailable', line: listenNoMicrophoneLine };
  return { state: 'unavailable', line: listenNoMicrophoneLine };
}

/**
 * The page's clock to the detector's: whatever rate the browser gave us, resampled to
 * 16 kHz. Linear interpolation, which is enough for a detector that only wants a
 * probability per 32 ms and is not a music pipeline.
 */
export function resampleTo16k(input: Float32Array, fromRate: number): Float32Array {
  const to = listenDefaults.sampleRate;
  if (!input.length || fromRate === to) return input;
  const ratio = fromRate / to;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const at = index * ratio;
    const low = Math.floor(at);
    const high = Math.min(input.length - 1, low + 1);
    const weight = at - low;
    out[index] = input[low] * (1 - weight) + input[high] * weight;
  }
  return out;
}

/** Float samples to the 16-bit mono the WAV header below describes. */
export function pcm16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]));
    out[index] = value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7fff);
  }
  return out;
}

/** One finished turn as a WAV file, which every recogniser in this build already reads. */
export function wavBytes(samples: Float32Array, rate = listenDefaults.sampleRate): Uint8Array {
  const pcm = pcm16(samples);
  const bytes = new Uint8Array(44 + pcm.length * 2);
  const view = new DataView(bytes.buffer);
  const label = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1)
      view.setUint8(offset + index, value.charCodeAt(index));
  };
  label(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  label(8, 'WAVE');
  label(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  for (let index = 0; index < pcm.length; index += 1)
    view.setInt16(44 + index * 2, pcm[index], true);
  return bytes;
}

/** What one frame did: whether it finished a turn, and whether it cut a reply. */
export type TurnPush = { turn?: Float32Array; bargeIn?: boolean };

/**
 * The audio a turn keeps.
 *
 * The gate opens 96 ms into speech, so a turn that started there would lose the first
 * syllable of every sentence. This keeps `prerollMs` of audio behind the gate and starts
 * the turn from that, which is what makes "Thursday" arrive as "Thursday" rather than
 * "ursday". It also caps a turn at `maxTurnMs`: a microphone that is always on must not
 * grow a buffer for as long as somebody leaves a room.
 */
export function createTurnTaker(
  options: { prerollMs?: number; maxTurnMs?: number; sampleRate?: number } = {},
): (frame: Float32Array, event: GateEvent | null) => TurnPush {
  const rate = options.sampleRate ?? listenDefaults.sampleRate;
  const prerollMs = options.prerollMs ?? listenDefaults.prerollMs;
  const maxTurnMs = options.maxTurnMs ?? listenDefaults.maxTurnMs;
  const prerollFrames = Math.ceil(prerollMs / ((listenDefaults.frameSamples / rate) * 1000));
  const maxSamples = Math.floor((maxTurnMs / 1000) * rate);
  const behind: Float32Array[] = [];
  let turn: Float32Array[] | null = null;
  let length = 0;

  return (frame, event) => {
    if (event === 'bargeIn') {
      // A reply was cut. The speech that cut it is the start of the next turn, and it is
      // already in the frame that decided it, so the turn opens here rather than losing it.
      turn = [...behind, frame];
      length = turn.reduce((sum, part) => sum + part.length, 0);
      behind.length = 0;
      return { bargeIn: true };
    }
    if (event === 'open') {
      turn = [...behind, frame];
      length = turn.reduce((sum, part) => sum + part.length, 0);
      behind.length = 0;
      return {};
    }
    if (event === 'close') {
      if (!turn) return {};
      turn.push(frame);
      length += frame.length;
      const done = new Float32Array(length);
      let at = 0;
      for (const part of turn) {
        done.set(part, at);
        at += part.length;
      }
      turn = null;
      length = 0;
      return { turn: done };
    }
    if (turn) {
      turn.push(frame);
      length += frame.length;
      if (length >= maxSamples) {
        const done = new Float32Array(length);
        let at = 0;
        for (const part of turn) {
          done.set(part, at);
          at += part.length;
        }
        turn = null;
        length = 0;
        return { turn: done };
      }
      return {};
    }
    behind.push(frame);
    if (behind.length > prerollFrames) behind.shift();
    return {};
  };
}

/** The detector, as this file needs it: one probability per 32 ms frame. */
export type Detector = { probability(frame: Float32Array): Promise<number> };

/**
 * Silero's own graph through onnxruntime-web, which this build already ships for the local
 * voice. Imported here rather than through the voice's loader because that loader reaches
 * for Node's module system, which has no place in a page.
 */
export async function createDetector(bytes: ArrayBuffer): Promise<Detector> {
  const ort = await import('onnxruntime-web');
  const session = await ort.InferenceSession.create(bytes);
  let h = new Float32Array(2 * 1 * 64);
  let c = new Float32Array(2 * 1 * 64);
  return {
    async probability(frame) {
      const out = await session.run({
        x: new ort.Tensor('float32', frame, [1, listenDefaults.frameSamples]),
        h: new ort.Tensor('float32', h, [2, 1, 64]),
        c: new ort.Tensor('float32', c, [2, 1, 64]),
      });
      h = Float32Array.from(out.new_h.data as ArrayLike<number>);
      c = Float32Array.from(out.new_c.data as ArrayLike<number>);
      return Number((out.prob.data as ArrayLike<number>)[0] ?? 0);
    },
  };
}

/** The detector file, from this app and nowhere else, checked before it is used. */
export async function loadDetector(fetcher: typeof fetch = fetch): Promise<Detector | null> {
  try {
    const response = await fetcher(listenDefaults.modelUrl);
    if (!response.ok) return null;
    const bytes = await response.arrayBuffer();
    return await createDetector(bytes);
  } catch {
    return null;
  }
}

/** What the listening microphone tells the page. */
export type ListenEvents = {
  /** A finished turn, as the WAV the session route takes. */
  turn?(bytes: Uint8Array): void;
  /** The owner said something over a reply that was playing. */
  bargeIn?(): void;
  state?(state: ListenState, line?: string): void;
};

export type Listen = {
  /** Opens the microphone and the detector, and starts deciding turns. */
  start(): Promise<void>;
  /** Closes both. A turn in flight is dropped rather than sent half-heard. */
  stop(): Promise<void>;
  /** Whether a reply is playing, so speech cuts it instead of opening a turn. */
  replyPlaying(playing: boolean): void;
  readonly state: ListenState;
};

/**
 * The microphone, once, for as long as the switch is on.
 *
 * The browser's own echo cancellation is asked for: a reply leaves through the speakers and
 * comes back through the microphone, and the detector must not hear the owner in it. Noise
 * suppression is left alone, because it is a filter built for speech and it reshapes the
 * silence this gate measures.
 */
export function createListen(events: ListenEvents = {}): Listen {
  let state: ListenState = 'off';
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let detector: Detector | null = null;
  let gate: GateState = gateClosed;
  let taker: ReturnType<typeof createTurnTaker> = createTurnTaker();
  let playing = false;
  let pending = new Float32Array(0);
  let generation = 0;

  const say = (next: ListenState, line?: string) => {
    state = next;
    events.state?.(next, line);
  };

  const consume = async (samples: Float32Array, mine: number) => {
    const size = listenDefaults.frameSamples;
    const joined = new Float32Array(pending.length + samples.length);
    joined.set(pending);
    joined.set(samples, pending.length);
    let at = 0;
    while (joined.length - at >= size) {
      const frame = joined.slice(at, at + size);
      at += size;
      const probability = detector ? await detector.probability(frame) : 0;
      if (mine !== generation) return;
      const step = gateStep(
        gate,
        { speech: probability >= listenDefaults.threshold, ms: listenFrameMs },
        gateDefaults,
        {
          replyPlaying: playing,
        },
      );
      gate = step.state;
      const pushed = taker(frame, step.event);
      if (pushed.bargeIn) events.bargeIn?.();
      if (pushed.turn) events.turn?.(wavBytes(pushed.turn));
    }
    pending = joined.slice(at);
  };

  return {
    get state() {
      return state;
    },

    replyPlaying(next) {
      playing = next;
    },

    async start() {
      if (state === 'listening' || state === 'starting') return;
      say('starting');
      const mine = ++generation;
      try {
        detector ??= await loadDetector();
        if (!detector) {
          say('unavailable', listenModelLine);
          return;
        }
        const opened = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: false,
            autoGainControl: true,
          },
        });
        if (mine !== generation) {
          for (const track of opened.getTracks()) track.stop();
          return;
        }
        stream = opened;
        context = new AudioContext({ sampleRate: listenDefaults.sampleRate });
        source = context.createMediaStreamSource(opened);
        processor = context.createScriptProcessor(4096, 1, 1);
        gate = gateClosed;
        taker = createTurnTaker();
        pending = new Float32Array(0);
        const rate = context.sampleRate;
        processor.onaudioprocess = (event) => {
          const input = event.inputBuffer.getChannelData(0);
          const samples = resampleTo16k(new Float32Array(input), rate);
          void consume(samples, mine);
        };
        source.connect(processor);
        // A processor that is not connected to anything is not called by every browser;
        // the gain is at zero, so connecting it to the speakers makes no sound.
        const mute = context.createGain();
        mute.gain.value = 0;
        processor.connect(mute);
        mute.connect(context.destination);
        await context.resume().catch(() => undefined);
        say('listening');
      } catch (cause) {
        const failed = listenError(cause);
        await this.stop();
        say(failed.state, failed.line);
      }
    },

    async stop() {
      generation += 1;
      if (processor) processor.onaudioprocess = null;
      processor?.disconnect();
      source?.disconnect();
      for (const track of stream?.getTracks() ?? []) track.stop();
      await context?.close().catch(() => undefined);
      processor = null;
      source = null;
      context = null;
      stream = null;
      gate = gateClosed;
      pending = new Float32Array(0);
      if (state !== 'off') say('off');
    },
  };
}

/** Base64 for the chunk body, in slices so a long turn does not blow the argument stack. */
export function listenAudio(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

/**
 * One turn through the session route the held circle already uses: open, send the whole
 * turn as one chunk, close. Its own session, so a turn that failed to be heard cannot
 * leave a half-open recording behind for the next one.
 */
export async function sendListenTurn(
  bytes: Uint8Array,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const created = await fetcher('/api/transcription/sessions', { method: 'POST' });
  if (!created.ok) throw new Error('The recording could not be opened.');
  const session = (await created.json()) as { id: string };
  try {
    const response = await fetcher(`/api/transcription/sessions/${session.id}/chunks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audio: listenAudio(bytes),
        mimeType: 'audio/wav',
        startMs: 0,
        endMs: Math.round((bytes.length - 44) / 32),
      }),
    });
    if (!response.ok) return '';
    const result = (await response.json()) as { line?: { text?: string } | null };
    return result.line?.text?.trim() ?? '';
  } finally {
    await fetcher(`/api/transcription/sessions/${session.id}/stop`, { method: 'POST' }).catch(
      () => undefined,
    );
  }
}

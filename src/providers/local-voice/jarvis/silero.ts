// Silero VAD (v4 graph: x/h/c -> prob/new_h/new_c), 16 kHz, 512-sample frames.
//
// The VAD is the clock the whole loop runs on: it decides when the person started
// Speaking, when they stopped, and therefore when the reply has to start.
//
// The runtime comes from the voice's own loader, not from a direct package import: the
// Same rules apply to the VAD as to the voice (native install, a directory named by
// LOCAL_VOICE_RUNTIME, or WebAssembly), so the VAD works wherever the voice works.
import { onnxRuntime, type OnnxRuntime, type OnnxSession } from '../../local-tts/runtime.ts';

export interface VadOptions {
  /** Speech probability that opens a turn. */
  threshold?: number;
  /** Probability below which a frame counts as silence. */
  negativeThreshold?: number;
  /** Silence needed to close the turn, in milliseconds. */
  endSilenceMs?: number;
  /** Speech needed to open the turn, in milliseconds. */
  startSpeechMs?: number;
}

export const FRAME_SAMPLES = 512;
// One frame of the clock the loop runs on, in milliseconds.
export const FRAME_MS = (FRAME_SAMPLES / 16000) * 1000;

export class SileroVad {
  private ort!: OnnxRuntime;
  private session!: OnnxSession;
  private h = new Float32Array(2 * 1 * 64);
  private c = new Float32Array(2 * 1 * 64);
  private readonly modelPath: string;
  readonly threshold: number;
  readonly negativeThreshold: number;
  readonly endSilenceMs: number;
  readonly startSpeechMs: number;
  /** Which runtime answered, for the benchmark log. */
  runtime = '';
  /** Per-frame probabilities, for the benchmark log. */
  frames = 0;
  computeMs = 0;

  constructor(modelPath: string, options: VadOptions = {}) {
    this.modelPath = modelPath;
    this.threshold = options.threshold ?? 0.5;
    this.negativeThreshold = options.negativeThreshold ?? 0.35;
    this.endSilenceMs = options.endSilenceMs ?? 300;
    this.startSpeechMs = options.startSpeechMs ?? 96;
  }

  async init(): Promise<void> {
    this.ort = await onnxRuntime();
    this.runtime = `${this.ort.name} from ${this.ort.from}`;
    this.session = await this.ort.InferenceSession.create(this.modelPath);
  }

  reset(): void {
    this.h = new Float32Array(2 * 1 * 64);
    this.c = new Float32Array(2 * 1 * 64);
  }

  async probability(frame: Float32Array): Promise<number> {
    const started = performance.now();
    const out = await this.session.run({
      x: new this.ort.Tensor('float32', frame, [1, FRAME_SAMPLES]),
      h: new this.ort.Tensor('float32', this.h, [2, 1, 64]),
      c: new this.ort.Tensor('float32', this.c, [2, 1, 64]),
    });
    this.h = Float32Array.from(out.new_h!.data as ArrayLike<number>);
    this.c = Float32Array.from(out.new_c!.data as ArrayLike<number>);
    this.frames += 1;
    this.computeMs += performance.now() - started;
    return Number((out.prob!.data as ArrayLike<number>)[0] ?? 0);
  }
}

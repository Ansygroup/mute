// Mute's own local Arabic voice (src/providers/local-tts), driven one sentence at
// A time so the first sentence is audible while the rest is still being made.
import { loadEngine, type LocalVoiceEngine } from '../../local-tts/engine.ts';
import { transliterate } from './transliterate.ts';

export class Tts {
  private engine: LocalVoiceEngine;
  loadMs = 0;
  warmMs = 0;
  private constructor(engine: LocalVoiceEngine) {
    this.engine = engine;
  }

  static async create(directory: string): Promise<Tts> {
    const started = performance.now();
    const engine = await loadEngine({ directory });
    const instance = new Tts(engine);
    instance.loadMs = performance.now() - started;
    return instance;
  }

  /** Pay the first-call cost now, so the first real reply is not the slow one. */
  async warm(): Promise<void> {
    const started = performance.now();
    await this.engine.say('تمام.');
    this.warmMs = performance.now() - started;
  }

  /** Time from text to the first playable chunk, and the whole reply's chunks. */
  async speak(text: string): Promise<{ firstChunkMs: number; chunks: number; audioMs: number }> {
    const started = performance.now();
    // The Arabic voice has no English phonemes; a Latin word written in Arabic
    // Letters is spoken instead of dropped.
    text = transliterate(text);
    let firstChunkMs = 0;
    let chunks = 0;
    let audioMs = 0;
    for await (const chunk of this.engine.stream(text)) {
      if (!chunks) firstChunkMs = performance.now() - started;
      chunks += 1;
      // 24 kHz, 16-bit mono.
      audioMs += (chunk.wav.length - 44) / 2 / 24;
    }
    return { firstChunkMs, chunks, audioMs };
  }

  /** The whole reply as one WAV, for building test clips. */
  /** The whole reply as one WAV. `raw` skips the Latin-to-Arabic rewrite, for tests. */
  async wav(text: string, options: { raw?: boolean } = {}): Promise<Buffer> {
    return this.engine.synthesize(options.raw ? text : transliterate(text));
  }

  async close(): Promise<void> {
    await this.engine.close();
  }
}

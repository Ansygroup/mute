/**
 * The English into Arabic translator, run on the same ONNX runtime the local voice uses.
 *
 * One direction only: the local model reads English well and mangles colloquial Arabic, so
 * Arabic speech stays on the chat model. Decoding is greedy, one token at a time, and stops
 * at the end token or the token limit, whichever comes first.
 */

import { onnxRuntime, type OnnxRuntime } from '../local-tts/runtime.ts';
import { ensureModels, modelDirectory } from './models.ts';
import { decode, encode, readVocabulary, type UnigramVocabulary } from './tokenizer.ts';

/** From the model's generation_config.json: it opens the decoder with `</s>` and ends on 0. */
const DECODER_START = 62_801;
const END = 0;
const MAX_TOKENS = 96;

export interface LocalTranslationEngine {
  /** The Arabic line for an English one. */
  translate(text: string): Promise<string>;
  release(): Promise<void>;
}

export interface LocalTranslationOptions {
  directory?: string;
  maxTokens?: number;
}

function tensor(
  runtime: OnnxRuntime,
  type: 'int64' | 'float32',
  data: Float32Array | BigInt64Array,
  dims: number[],
) {
  return new runtime.Tensor(type, data, dims);
}

function idsTensor(runtime: OnnxRuntime, ids: readonly number[]) {
  return tensor(runtime, 'int64', BigInt64Array.from(ids.map((id) => BigInt(id))), [1, ids.length]);
}

function maskTensor(runtime: OnnxRuntime, length: number) {
  return tensor(runtime, 'int64', new BigInt64Array(length).fill(1n), [1, length]);
}

/** The id the greedy step picks: the largest score in the last row of the logits. */
function argmax(logits: { data: ArrayLike<number>; dims: readonly number[] }): number {
  const vocabulary = logits.dims[2];
  const offset = (logits.dims[1] - 1) * vocabulary;
  let best = 0;
  let score = Number.NEGATIVE_INFINITY;
  for (let id = 0; id < vocabulary; id += 1) {
    const value = logits.data[offset + id];
    if (value > score) {
      score = value;
      best = id;
    }
  }
  return best;
}

export async function loadEngine(
  options: LocalTranslationOptions = {},
): Promise<LocalTranslationEngine> {
  const paths = await ensureModels(options.directory ?? modelDirectory());
  const runtime = await onnxRuntime();
  const vocabulary: UnigramVocabulary = readVocabulary(paths.get('tokenizer.json') ?? '');
  const encoder = await runtime.InferenceSession.create(paths.get('encoder.onnx') ?? '');
  const decoder = await runtime.InferenceSession.create(paths.get('decoder.onnx') ?? '');
  const limit = options.maxTokens ?? MAX_TOKENS;

  return {
    async translate(text: string) {
      const ids = encode(vocabulary, text);
      const encoded = await encoder.run({
        input_ids: idsTensor(runtime, ids),
        attention_mask: maskTensor(runtime, ids.length),
      });
      const hidden = encoded.last_hidden_state ?? Object.values(encoded)[0];
      const tokens = [DECODER_START];
      for (let step = 0; step < limit; step += 1) {
        const out = await decoder.run({
          input_ids: idsTensor(runtime, tokens),
          encoder_attention_mask: maskTensor(runtime, ids.length),
          encoder_hidden_states: hidden,
        });
        const logits = (out.logits ?? Object.values(out)[0]) as {
          data: ArrayLike<number>;
          dims: readonly number[];
        };
        const next = argmax(logits);
        if (next === END) break;
        tokens.push(next);
      }
      return decode(vocabulary, tokens.slice(1));
    },
    async release() {
      await encoder.release?.();
      await decoder.release?.();
    },
  };
}

// One line through the Marian encoder and its merged decoder.
//
// Greedy, not the four beams the model was published with: a beam is four decodes per token, and
// The listener is waiting. The decoder carries its own cache, so each step reads one token and
// The keys the step before it already computed.

import type { OnnxRuntime, OnnxSession, OnnxValue } from '../local-tts/runtime.ts';
import type { Tokenizer } from './tokenizer.ts';

export interface MarianConfig {
  decoderStartId: number;
  endId: number;
  /** The piece the decoder never says, which is also where it starts. */
  padId: number;
  layers: number;
  heads: number;
  headDim: number;
  maxNewTokens: number;
}

export const opusMtEnAr: MarianConfig = {
  decoderStartId: 62_801,
  endId: 0,
  padId: 62_801,
  layers: 6,
  heads: 8,
  headDim: 64,
  maxNewTokens: 128,
};

export interface MarianSessions {
  runtime: OnnxRuntime;
  tokenizer: Tokenizer;
  encoder: OnnxSession;
  decoder: OnnxSession;
}

/** The runtime's Tensor class, which the port describes for the two types the voice uses. */
type TensorConstructor = new (
  type: string,
  data: Float32Array | BigInt64Array | Uint8Array,
  dims: number[],
) => unknown;

/** The highest scoring piece of the last position, with the start piece never chosen. */
function argmax(logits: OnnxValue, config: MarianConfig): number {
  const data = logits.data as ArrayLike<number>;
  const vocab = logits.dims.at(-1) ?? data.length;
  const offset = data.length - vocab;
  let best = Number.NEGATIVE_INFINITY;
  let chosen = config.endId;
  for (let id = 0; id < vocab; id += 1) {
    if (id === config.padId) continue;
    const score = data[offset + id] ?? Number.NEGATIVE_INFINITY;
    if (score > best) {
      best = score;
      chosen = id;
    }
  }
  return chosen;
}

export async function translateLine(
  sessions: MarianSessions,
  text: string,
  config: MarianConfig = opusMtEnAr,
): Promise<string> {
  const { runtime, tokenizer, encoder, decoder } = sessions;
  const Tensor = runtime.Tensor as unknown as TensorConstructor;
  const int64 = (values: number[], dims: number[]) =>
    new Tensor(
      'int64',
      BigInt64Array.from(values, (value) => BigInt(value)),
      dims,
    );
  const ids = tokenizer.encode(text);
  const mask = new Array<number>(ids.length).fill(1);
  const encoded = await encoder.run({
    input_ids: int64(ids, [1, ids.length]),
    attention_mask: int64(mask, [1, ids.length]),
  });
  const hidden = encoded.last_hidden_state;
  if (!hidden) throw new Error('The translation encoder returned no states.');

  const encoderMask = int64(mask, [1, ids.length]);
  // The decoder starts with nothing of its own and with the encoder's length of cross-attention
  // Slots, which is the shape its graph declares for them.
  let cache: Record<string, unknown> = {};
  for (let layer = 0; layer < config.layers; layer += 1) {
    for (const kind of ['key', 'value']) {
      cache[`past_key_values.${layer}.decoder.${kind}`] = new Tensor(
        'float32',
        new Float32Array(0),
        [1, config.heads, 0, config.headDim],
      );
      cache[`past_key_values.${layer}.encoder.${kind}`] = new Tensor(
        'float32',
        new Float32Array(config.heads * ids.length * config.headDim),
        [1, config.heads, ids.length, config.headDim],
      );
    }
  }

  const encoderPast: Record<string, unknown> = {};
  let branch = new Tensor('bool', Uint8Array.from([0]), [1]);
  let input = [config.decoderStartId];
  const produced: number[] = [];
  for (let step = 0; step < config.maxNewTokens; step += 1) {
    const out = await decoder.run({
      input_ids: int64(input, [1, input.length]),
      encoder_attention_mask: encoderMask,
      encoder_hidden_states: new Tensor(
        'float32',
        Float32Array.from(hidden.data as ArrayLike<number>),
        [...hidden.dims],
      ),
      use_cache_branch: branch,
      ...cache,
    });
    const logits = out.logits;
    if (!logits) throw new Error('The translation decoder returned no scores.');
    const next = argmax(logits, config);
    if (next === config.endId) break;
    produced.push(next);
    input = [next];
    // The cache the decoder hands back is the cache it reads next, so nothing is copied. The
    // Encoder's half is kept from the first step: it never changes, and this export hands back a
    // Wrecked shape for it once the cache branch is the one that runs.
    const nextCache: Record<string, unknown> = {};
    for (let layer = 0; layer < config.layers; layer += 1) {
      for (const kind of ['key', 'value']) {
        const decoderName = `past_key_values.${layer}.decoder.${kind}`;
        const encoderName = `past_key_values.${layer}.encoder.${kind}`;
        const decoderValue = out[`present.${layer}.decoder.${kind}`];
        if (decoderValue) nextCache[decoderName] = decoderValue;
        const encoderValue = encoderPast[encoderName] ?? out[`present.${layer}.encoder.${kind}`];
        if (encoderValue) {
          encoderPast[encoderName] = encoderValue;
          nextCache[encoderName] = encoderValue;
        }
      }
    }
    cache = nextCache;
    branch = new Tensor('bool', Uint8Array.from([1]), [1]);
  }
  return tokenizer.decode(produced);
}

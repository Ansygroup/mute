// The tokenizer the translation model reads, from the model's own tokenizer.json.
//
// It is a Marian model: a Unigram vocabulary of 62,802 pieces, split on whitespace, with every
// Word carrying the sentencepiece marker. Only the two operations a translation needs are here,
// Encode and decode, so a 30 MB tokenizer library is not pulled in for them.

const marker = '\u2581';

export interface UnigramModel {
  type: string;
  vocab: Array<[string, number]>;
  unk_id?: number;
}

export interface Tokenizer {
  /** The piece ids of one line, ending with the end-of-sequence piece. */
  encode(text: string): number[];
  /** The text those ids spell. */
  decode(ids: readonly number[]): string;
  readonly unknownId: number;
  readonly endId: number;
}

export interface TokenizerOptions {
  endId?: number;
  unknownId?: number;
  /** Longest piece in characters the search tries, which bounds the work per position. */
  maxPiece?: number;
}

export function createTokenizer(json: unknown, options: TokenizerOptions = {}): Tokenizer {
  const model = (json as { model?: UnigramModel } | null)?.model;
  if (!model || model.type !== 'Unigram' || !Array.isArray(model.vocab))
    throw new Error('The translation model has no Unigram vocabulary in its tokenizer file.');

  const pieces: string[] = [];
  const ids = new Map<string, number>();
  const scores = new Map<string, number>();
  let longest = 1;
  for (const [index, entry] of model.vocab.entries()) {
    const piece = entry?.[0];
    if (typeof piece !== 'string') continue;
    pieces[index] = piece;
    ids.set(piece, index);
    scores.set(piece, typeof entry[1] === 'number' ? entry[1] : 0);
    if ([...piece].length > longest) longest = [...piece].length;
  }

  const unknownId = options.unknownId ?? model.unk_id ?? 1;
  const endId = options.endId ?? 0;
  const maxPiece = Math.min(options.maxPiece ?? 24, longest);

  /**
   * The cheapest way to spell one word, which is the highest sum of piece scores. A character
   * the vocabulary does not hold still has to reach the model, so it goes in as the unknown piece
   * rather than being dropped from the line.
   */
  function encodeWord(word: string): number[] {
    const chars = [...`${marker}${word}`];
    const best = new Array<number>(chars.length + 1).fill(Number.POSITIVE_INFINITY);
    const from = new Array<number>(chars.length + 1).fill(-1);
    best[0] = 0;
    for (let start = 0; start < chars.length; start += 1) {
      if (!Number.isFinite(best[start])) continue;
      const limit = Math.min(maxPiece, chars.length - start);
      for (let length = 1; length <= limit; length += 1) {
        const piece = chars.slice(start, start + length).join('');
        const score = scores.get(piece);
        if (score === undefined) continue;
        const candidate = best[start] - score;
        if (candidate < best[start + length]) {
          best[start + length] = candidate;
          from[start + length] = start;
        }
      }
    }
    if (!Number.isFinite(best[chars.length])) return [unknownId];
    const out: number[] = [];
    for (let at = chars.length; at > 0; at = from[at]) {
      const piece = chars.slice(from[at], at).join('');
      const id = ids.get(piece);
      if (id !== undefined) out.push(id);
    }
    return out.reverse();
  }

  return {
    unknownId,
    endId,
    encode(text) {
      const words = text.trim().split(/\s+/).filter(Boolean);
      const encoded = words.flatMap((word) => encodeWord(word));
      return [...encoded, endId];
    },
    decode(idsToDecode) {
      const text = idsToDecode
        .map((id) => (id === endId || id === unknownId ? '' : (pieces[id] ?? '')))
        .join('')
        .split(marker)
        .join(' ');
      return text.trim();
    },
  };
}

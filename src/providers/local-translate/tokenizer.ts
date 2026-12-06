/**
 * The vocabulary the English into Arabic translation model was trained with, read from the
 * model's own tokenizer.json. It is a Unigram vocabulary: pieces with log scores, encoded
 * by the highest scoring path through the text, decoded by joining pieces and turning the
 * word marker back into a space. No tokenizer library is installed, and one is not needed
 * for a single direction.
 */

import { readFileSync } from 'node:fs';

export interface UnigramVocabulary {
  /** Id to piece. */
  pieces: string[];
  /** Piece to its log score. */
  scores: Map<string, number>;
  /** Longest piece in characters, which bounds the search. */
  longest: number;
  end: number;
  unknown: number;
}

interface TokenizerJson {
  model: { type: string; vocab: [string, number][]; unk_id?: number; byte_fallback?: boolean };
  added_tokens?: { id: number; content: string }[];
}

/** The word marker the model uses in place of a space. */
export const WORD_MARKER = '\u2581';

export function readVocabulary(path: string): UnigramVocabulary {
  const json = JSON.parse(readFileSync(path, 'utf8')) as TokenizerJson;
  if (json.model?.type !== 'Unigram')
    throw new Error(`Expected a Unigram vocabulary, found ${String(json.model?.type)}.`);
  const pieces = json.model.vocab.map(([piece]) => piece);
  const scores = new Map(json.model.vocab);
  for (const token of json.added_tokens ?? []) pieces[token.id] = token.content;
  const end = pieces.indexOf('</s>');
  return {
    pieces,
    scores,
    longest: Math.max(...pieces.map((piece) => piece.length)),
    end: end >= 0 ? end : 0,
    unknown: json.model.unk_id ?? 0,
  };
}

/**
 * The highest scoring split of `text` into known pieces. Unigram scores are log
 * probabilities, so the best path is the one with the largest sum; a piece the vocabulary
 * does not hold costs the unknown score, which keeps the search from failing outright.
 */
export function encode(vocabulary: UnigramVocabulary, text: string): number[] {
  const normalized = `${WORD_MARKER}${text.trim().replace(/\s+/g, WORD_MARKER)}`;
  const ids = new Map(vocabulary.pieces.map((piece, id) => [piece, id]));
  const unknown = vocabulary.scores.get('<unk>') ?? -10;
  const best = new Array<number>(normalized.length + 1).fill(Number.NEGATIVE_INFINITY);
  const from = new Array<number>(normalized.length + 1).fill(-1);
  best[0] = 0;
  for (let start = 0; start < normalized.length; start += 1) {
    if (best[start] === Number.NEGATIVE_INFINITY) continue;
    for (
      let length = 1;
      length <= vocabulary.longest && start + length <= normalized.length;
      length += 1
    ) {
      const piece = normalized.slice(start, start + length);
      const score =
        vocabulary.scores.get(piece) ?? (length === 1 ? unknown : Number.NEGATIVE_INFINITY);
      if (score === Number.NEGATIVE_INFINITY) continue;
      const end = start + length;
      const total = best[start] + score;
      if (total > best[end]) {
        best[end] = total;
        from[end] = start;
      }
    }
  }
  const out: number[] = [];
  for (let at = normalized.length; at > 0; at = from[at]) {
    if (from[at] < 0) {
      out.length = 0;
      break;
    }
    const piece = normalized.slice(from[at], at);
    out.unshift(ids.get(piece) ?? vocabulary.unknown);
  }
  return out.length > 0
    ? [...out, vocabulary.end]
    : [...text.split('').map(() => vocabulary.unknown), vocabulary.end];
}

/** The text a run of ids stands for: pieces joined, the word marker turned back into a space. */
export function decode(vocabulary: UnigramVocabulary, ids: readonly number[]): string {
  const pieces: string[] = [];
  for (const id of ids) {
    if (id === vocabulary.end) break;
    const piece = vocabulary.pieces[id];
    if (piece === undefined || piece === '<unk>') continue;
    pieces.push(piece);
  }
  return pieces.join('').split(WORD_MARKER).join(' ').trim();
}

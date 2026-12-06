// Diacritizer for the Arabic voice.
//
// Bare Arabic text goes in and the same letters come back with harakat. The
// Model is ichkil's character-level tagger (MIT, https://github.com/Ichkil/
// Ichkil-js, model ichkil/ichkil), pinned and hashed in models.ts. Its label
// Table and normalization are reproduced here so the voice runs on the ONNX
// Runtime this app already ships instead of a second copy of it, and its
// Attribution is recorded in desktop/licenses/speech.md.

import type { InferenceSession } from 'onnxruntime-node';

// Label 0 is a non-letter, 1 is a letter with no haraka, then the harakat and
// Their shadda and tanwin combinations, in the order the model was trained on.
const LABELS: { combo: string; name: string }[] = [
  { combo: '', name: 'non-letter token' },
  { combo: '', name: 'letter carries no haraka' },
  { combo: '\u064E', name: 'fatha' },
  { combo: '\u064F', name: 'damma' },
  { combo: '\u0650', name: 'kasra' },
  { combo: '\u0652', name: 'sukun' },
  { combo: '\u0651', name: 'shadda' },
  { combo: '\u0651\u064E', name: 'shadda and fatha' },
  { combo: '\u0651\u064F', name: 'shadda and damma' },
  { combo: '\u0651\u0650', name: 'shadda and kasra' },
  { combo: '\u064B', name: 'tanwin fatha' },
  { combo: '\u064C', name: 'tanwin damma' },
  { combo: '\u064D', name: 'tanwin kasra' },
  { combo: '\u0651\u064B', name: 'shadda and tanwin fatha' },
  { combo: '\u0651\u064C', name: 'shadda and tanwin damma' },
  { combo: '\u0651\u064D', name: 'shadda and tanwin kasra' },
];
const LABEL_TO_COMBO = LABELS.map((label) => label.combo);
const NUM_LABELS = LABEL_TO_COMBO.length;

const LETTER = /[\u0621-\u063A\u0641-\u064A]/;
const DIACRITIC = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL = '\u0640';

// Letters that look the same to a reader are folded to the form the tagger was
// Trained on: alef wasla to alef, Farsi yeh, keheh and heh goal to their Arabic
// Forms, and a no-break space to a space.
const CHAR_MAP = new Map<string, string>([
  ['\u0671', '\u0627'],
  ['\u06CC', '\u064A'],
  ['\u06A9', '\u0643'],
  ['\u06C1', '\u0647'],
  ['\u00A0', ' '],
]);

export function normalizeArabic(text: string): string {
  let value = text.normalize('NFC');
  value = [...value].map((character) => CHAR_MAP.get(character) ?? character).join('');
  value = value.replace(/[\u200B-\u200F\uFEFF]/g, '');
  return value.replace(/\s+/g, ' ').trim();
}

/** The letters the tagger sees: no harakat, no tatweel, folded letters. */
export function bareLetters(text: string): string {
  return normalizeArabic(text).replace(DIACRITIC, '').split(TATWEEL).join('');
}

export interface Diacritizer {
  /** The text with harakat, in the same letter order it was given. */
  diacritize(text: string): Promise<string>;
}

export interface DiacritizerOptions {
  session: InferenceSession;
  config: { sym2id: Record<string, number> };
  /** The runtime's Tensor constructor, passed in so this module loads no native code. */
  Tensor: new (type: 'int64', data: BigInt64Array, dims: number[]) => unknown;
}

export function createDiacritizer({ session, config, Tensor }: DiacritizerOptions): Diacritizer {
  const unknown = config.sym2id['<unk>'] ?? 1;
  return {
    async diacritize(text: string) {
      const bare = bareLetters(text);
      if (!bare) return text;
      const ids = Int32Array.from(
        [...bare].map((character) => config.sym2id[character] ?? unknown),
      );
      const input = new Tensor(
        'int64',
        BigInt64Array.from(ids, (id) => BigInt(id)),
        [1, ids.length],
      );
      const output = await session.run({ input_ids: input } as never);
      const logits = output.logits ?? Object.values(output)[0];
      if (!logits) throw new Error('The diacritizer returned nothing.');
      const data = logits.data as Float32Array;
      const letters = [...bare];
      let out = '';
      for (let index = 0; index < letters.length; index += 1) {
        const character = letters[index]!;
        if (!LETTER.test(character)) {
          out += character;
          continue;
        }
        const offset = index * NUM_LABELS;
        let best = 0;
        let bestValue = -Infinity;
        for (let label = 0; label < NUM_LABELS; label += 1) {
          const value = data[offset + label] ?? -Infinity;
          if (value > bestValue) {
            bestValue = value;
            best = label;
          }
        }
        out += character + (LABEL_TO_COMBO[best] ?? '');
      }
      return out;
    },
  };
}

/**
 * What OCR gets wrong about numbers, and the one repair that is safe.
 *
 * The Windows OCR engine reads a zero as `Ø` in some fonts and sizes: a real screen
 * reading came back as `invoice 418Ø, total 125Ø.ØØ EGP` where the screen said
 * `invoice 4180, total 1250.00 EGP`. A caller that parses that gets no amount at all.
 *
 * The repair is deliberately narrow. `Ø` is a letter in Danish and Norwegian, and a
 * blind replacement would turn `Ørsted` into `0rsted` and corrupt a name that OCR read
 * correctly. So a `Ø` is replaced only where it sits in a number: directly next to a
 * digit, or next to a digit across a decimal point. In `Ørsted`, in `BØRGE`, or standing
 * alone, the letter is left exactly as it came.
 *
 * The passes repeat because a run has to fall one at a time: in `1ØØ` the second `Ø` only
 * becomes a candidate once the first one has become a digit.
 */

const LOOKALIKE = /[\u00D8\u00F8]/g;
const PASSES: readonly RegExp[] = [
  // 418Ø
  /(?<=\d)[\u00D8\u00F8]/gu,
  // Ø5
  /[\u00D8\u00F8](?=\d)/gu,
  // 1250.ØØ
  /(?<=\d\.)[\u00D8\u00F8]/gu,
  // Ø.50
  /[\u00D8\u00F8](?=\.\d)/gu,
];

/** A whole OCR reading, repaired only where a zero was read as `Ø`. */
export function normalizeOcrText(text: string): string {
  let out = text;
  for (let pass = 0; pass < 8; pass += 1) {
    const before = out;
    for (const pattern of PASSES) out = out.replace(pattern, '0');
    if (out === before) break;
  }
  return out;
}

/** Whether a string holds a zero that OCR read as `Ø`. */
export function hasOcrZero(text: string): boolean {
  return LOOKALIKE.test(text) && normalizeOcrText(text) !== text;
}

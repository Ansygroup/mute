/**
 * Writes a number that was said as words as digits, before the line is translated.
 *
 * The translation model reads "two thousand and nineteen" as two numbers and answers
 * "اثنين ألف وتسعة عشر", and it turns some spelled-out numbers into the wrong digit: on six
 * written lines it read "three hundred and forty-two" as 42 and "one hundred and five" as 125.
 * A number in digits is then a value the translator masks and puts back untouched, so the
 * listener hears the number that was said.
 */

const units: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const scales: Record<string, number> = { hundred: 100, thousand: 1000, million: 1_000_000 };

const isNumberWord = (word: string) => word in units || word in scales;

/**
 * The number a run of number words names, or null when the run is not one number.
 *
 * A run is one number only if its words fit together: "twenty-one" is one, while "nine and
 * eleven" is two numbers with a word between them, and is left alone.
 */
function numberFor(words: string[]): number | null {
  let total = 0;
  let current = 0;
  let hasUnit = false;
  let hasTens = false;
  let afterScale = false;
  for (const word of words) {
    if (word === 'and') {
      if (!afterScale) return null;
      continue;
    }
    if (word in units) {
      const unit = units[word];
      if (unit >= 10 && unit % 10 === 0) {
        if (hasTens || hasUnit) return null;
        current += unit;
        hasTens = true;
      } else {
        if (hasUnit) return null;
        current += unit;
        hasUnit = true;
      }
      afterScale = false;
      continue;
    }
    const scale = scales[word];
    if (current === 0) return null;
    if (scale === 100) {
      current *= 100;
    } else {
      total += current * scale;
      current = 0;
    }
    hasTens = false;
    hasUnit = false;
    afterScale = true;
  }
  return total + current;
}

/** The line with every number said as words written as digits, and everything else untouched. */
export function digitsForNumberWords(text: string): string {
  const parts = text.match(/[A-Za-z]+(?:-[A-Za-z]+)*|[^A-Za-z]+/g) ?? [];
  const out: string[] = [];
  let run: string[] = [];
  let runWords: string[] = [];
  let lastWasScale = false;
  // Closes the run: a number replaces it, and a run that is not one number is written back.
  const close = () => {
    if (run.length === 0) return;
    let end = run.length;
    while (end > 0 && /^\s+$/.test(run[end - 1] ?? '')) end -= 1;
    const trailing = run.slice(end);
    const number = runWords.length > 0 ? numberFor(runWords) : null;
    if (number === null) out.push(...run);
    else out.push(String(number), ...trailing);
    run = [];
    runWords = [];
    lastWasScale = false;
  };
  for (const part of parts) {
    const pieces = /^[A-Za-z]/.test(part) ? part.toLowerCase().split('-') : [];
    const isNumber =
      pieces.length > 0 && pieces.every((piece) => isNumberWord(piece) || piece === 'and');
    if (isNumber && pieces[0] === 'and' && (!lastWasScale || runWords.length === 0)) {
      // An "and" that does not join a scale word closes the run, so "nine and eleven" is two
      // Numbers and not the number twenty.
      close();
      out.push(part);
      continue;
    }
    if (isNumber) {
      run.push(part);
      runWords.push(...pieces);
      lastWasScale = pieces[pieces.length - 1] in scales;
      continue;
    }
    if (run.length > 0 && /^\s+$/.test(part)) {
      run.push(part);
      continue;
    }
    close();
    out.push(part);
  }
  close();
  return out.join('');
}

/**
 * Keeps the values in a line literal while the line is translated.
 *
 * A translation that changes a time, a price or a number is worse than a clumsy sentence: the
 * listener hears a different appointment or a different total. Every value is replaced with a
 * marker before the translation and put back afterwards, so only the words are translated.
 */

export type ValueKind = 'date' | 'time' | 'price' | 'number';

export interface ProtectedText {
  /** The line with every value replaced by a marker such as `<T1>`. */
  masked: string;
  /** The values in the order they appeared, so the marker number is their position. */
  values: string[];
}

const letters: Record<ValueKind, string> = { date: 'D', time: 'T', price: 'P', number: 'N' };

// One pass, most specific first: a date is not three numbers, a time is not two, and a price
// Keeps the currency written next to it. The arabic currency words stay outside the value
// Because they are words the translation should carry, not symbols it could move.
const pattern =
  /(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)|(\d{1,2}:\d{2}(?:\s?(?:am|pm))?)|([$€£]\s?\d[\d,.]*|\b\d[\d,.]*\s?(?:USD|EUR|EGP|GBP|dollars?|euros?|pounds?)\b)|(\d[\d,.]*)/gi;

const kinds: ValueKind[] = ['date', 'time', 'price', 'number'];

export function protectValues(text: string): ProtectedText {
  const values: string[] = [];
  const masked = text.replace(pattern, (match, date, time, price, number) => {
    const found = [date, time, price, number].findIndex((part) => part !== undefined);
    const kind = kinds[found] ?? 'number';
    values.push(match);
    return `<${letters[kind]}${values.length}>`;
  });
  return { masked, values };
}

export function restoreValues(text: string, values: string[]): string {
  const restored = text.replace(/<([DTPN])(\d+)>/g, (marker, _letter: string, index: string) => {
    const value = values[Number(index) - 1];
    return value === undefined ? marker : value;
  });
  const missing = values.filter((value) => !restored.includes(value));
  if (missing.length > 0) {
    const what = missing.length === 1 ? 'value' : 'values';
    throw new Error(`the translation dropped ${missing.length} ${what}: ${missing.join(', ')}`);
  }
  return restored;
}

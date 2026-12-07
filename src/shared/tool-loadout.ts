/**
 * How much of a loaded tool's description the search result carries.
 *
 * The result of a tool search is a list of "- name: description" lines, and the
 * descriptions are written for the model to choose with, not to call with: the
 * schema arrives in the next request's tool declarations. Measured on the 15
 * recorded sessions of 2026-12-07, those results were 128,233 characters, 39.2%
 * of everything the requests carried, at about 9,864 characters a call.
 *
 * One line each is enough to choose. The first sentence of the description is
 * kept, cut at this many characters.
 */
export const LOADED_LINE_CHARS = 100;

const LOADED_LINE = /^(-\s+[A-Za-z0-9_.-]+:\s*)(.*)$/;

function firstSentence(text: string) {
  const end = text.search(/\.(\s|$)/);
  const sentence = end === -1 ? text : text.slice(0, end + 1);
  return sentence.length > LOADED_LINE_CHARS
    ? `${sentence.slice(0, LOADED_LINE_CHARS).trimEnd()}…`
    : sentence;
}

/**
 * Rewrites a tool-search result into one short line per loaded tool. Anything
 * that is not a loaded-tool list (a guide block, an error, a call result) comes
 * back untouched, so nothing else in the result is lost.
 */
export function compactLoadedTools<T extends { type: string; text?: string }>(content: T[]): T[] {
  return content.map((part) => {
    if (part.type !== 'text' || typeof part.text !== 'string') return part;
    if (!part.text.startsWith('Loaded ') || !part.text.includes('\n- ')) return part;
    const lines = part.text.split('\n').map((line) => {
      const match = LOADED_LINE.exec(line);
      return match ? `${match[1]}${firstSentence(match[2])}` : line;
    });
    return { ...part, text: lines.join('\n') };
  });
}

export interface TrimOptions {
  /** Results up to this many characters are kept whole. */
  maxChars: number;
  /** Characters kept from the start and from the end of a longer result. */
  headChars: number;
  tailChars: number;
}

export interface TrimmedResult {
  /** What goes into the context. */
  text: string;
  trimmed: boolean;
  originalChars: number;
  omittedChars: number;
  /** True when the caller must save the full original to a file, so nothing is lost. */
  keepOriginal: boolean;
}

export const defaultTrim: TrimOptions = { maxChars: 4000, headChars: 1500, tailChars: 1000 };

/**
 * Queue item K5: trim a large tool result in the context and keep the full original in a file.
 * Pure: it decides what the context sees and says whether the original must be saved. The marker
 * in the middle states how much was left out and that the full result is in the saved file, so the
 * model knows to go back to the source instead of guessing (principle P9).
 */
export function trimToolResult(
  result: string,
  fileName: string,
  options: TrimOptions = defaultTrim,
): TrimmedResult {
  const originalChars = result.length;
  const sane = options.headChars + options.tailChars < options.maxChars;
  if (originalChars <= options.maxChars || !sane) {
    return { text: result, trimmed: false, originalChars, omittedChars: 0, keepOriginal: false };
  }
  const omittedChars = originalChars - options.headChars - options.tailChars;
  const marker = `\n[... ${omittedChars} characters left out. The full result is in ${fileName}. ...]\n`;
  const text =
    result.slice(0, options.headChars) + marker + result.slice(originalChars - options.tailChars);
  return { text, trimmed: true, originalChars, omittedChars, keepOriginal: true };
}

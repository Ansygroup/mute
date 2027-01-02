/*
 * The words the page uses while the model on this computer is not ready yet, in one place, because
 * they were in two and it cost five walks.
 *
 * The app writes the line and the packaged voice walk reads it to decide whether the press it made
 * reached anything. Every time the app grew a new way to say "preparing", the reader kept the old
 * pair of phrases, and a page that was plainly working read as a page with nothing on it: run
 * 53253399716 failed with "the press reached nothing" over a screen saying "Zero is starting on
 * this computer. It will be answering in a moment."
 *
 * So the sentences and the reader are built here, the component renders these sentences, the walk
 * builds its pattern from `modelStatusWords`, and `tests/model-status-lines.test.ts` fails if a
 * preparing sentence stops matching or a sentence that is not preparing starts to.
 */

/**
 * The words that mean "the model is on its way". A sentence carrying one of these is preparation;
 * the walk needs to see one before and after the press.
 */
export const modelStatusWords = ['getting ready', 'starting', 'downloading', 'loading'];

/** The page's line while the model is downloading, with the bytes when they are known. */
export function preparingLine(progress = '') {
  return `Zero is getting ready on this computer${progress}. It will start answering by itself; you can leave this open.`;
}

/** The page's line while the model is being started. */
export function startingLine() {
  return 'Zero is starting on this computer. It will be answering in a moment.';
}

/** The page's line when the model failed. Not preparation: nothing is coming on its own. */
export function failedLine(message) {
  return `Zero could not start${message ? `: ${message}` : '.'}`;
}

/** The page's line when this computer cannot run the model at all. Not preparation either. */
export function cannotRunLine() {
  return 'Zero cannot run on this computer, so I cannot answer yet.';
}

/**
 * The reader's pattern, built from the same words. One alternation, matched against the page's
 * text, and a line that carries one of the words is the line the walk is looking for.
 */
export function modelStatusPattern() {
  return new RegExp(`[^\\n]*(${modelStatusWords.join('|')})[^\\n]*`, 'i');
}

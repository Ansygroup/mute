// The two times a turn produces, each written once, by its own definition.
//
// A reply appears, and then it may keep changing while the model streams. Those are two events and
// they are two fields: `firstReplyMs` is the first sample that showed answer text, and `settledMs`
// is the first sample at which that text had been unchanged for `settleMs`. Neither is ever
// assigned twice, and neither is derived from the other by arithmetic.
//
// Before 2026-12-29 the first-run check wrote `firstReplyMs` twice - once inside the polling loop as
// the sample time minus a guessed two seconds, then again after the loop as the end of polling - so
// the number it reported was when the loop noticed the answer had stopped changing, not when the
// answer arrived. The check below is the case that catches it: a reply that appears at 1800 ms and
// is still there at 9000 ms must report 1800, whatever the loop was doing at 9000.
//
// An empty text is not a reply and is not a sample of one: status lines, timestamps and the echoed
// question are removed before this sees anything, and an empty result means "nothing on the page
// yet". A reply that leaves the page after appearing clears the settled time, because a bubble that
// was taken away had not settled.
export class ReplyMarks {
  #settleMs;
  #firstReplyMs = null;
  #settledMs = null;
  #text = '';
  #stableSince = null;

  constructor({ settleMs = 1000 } = {}) {
    this.#settleMs = settleMs;
  }

  observe(atMs, text) {
    const answer = String(text ?? '');
    if (!answer) {
      this.#text = '';
      this.#stableSince = null;
      this.#settledMs = null;
      return this;
    }
    if (this.#firstReplyMs === null) this.#firstReplyMs = atMs;
    if (answer !== this.#text) {
      this.#text = answer;
      this.#stableSince = atMs;
      this.#settledMs = null;
      return this;
    }
    if (this.#settledMs === null && atMs - this.#stableSince >= this.#settleMs) {
      this.#settledMs = atMs;
    }
    return this;
  }

  /** When answer text first reached the page, or null when it never did. Written once. */
  get firstReplyMs() {
    return this.#firstReplyMs;
  }

  /** When that text had stopped changing, or null when it had not. Written once per change. */
  get settledMs() {
    return this.#settledMs;
  }

  /** The answer as it last read, which is what a record quotes. */
  get text() {
    return this.#text;
  }

  /** Text appeared and never stopped changing inside the window: a reply that is not an answer yet. */
  get unsettled() {
    return this.#firstReplyMs !== null && this.#settledMs === null;
  }
}

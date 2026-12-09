/**
 * Turns a revising transcript into the lines the translator hears.
 *
 * The transcriber does not produce a finished sentence: it produces its current best guess and then
 * rewrites it, so "I will call you at three" arrives before "I will call you at 3:30". Pushing both
 * would make the listener hear the sentence twice, so a line is held until it stops being revised,
 * and only its last text is pushed. A new line pushes the one before it straight away, so the wait
 * is bounded by one line rather than by the timer.
 */

import type { TranscriptLine } from '../shared/live-transcription.ts';

export interface TranscriptFeedStats {
  /** Lines handed to the translator. */
  pushed: number;
  /** Times a line arrived again with new text before it was pushed. */
  revised: number;
}

export interface TranscriptFeedOptions {
  /** Receives the finished text of a line. */
  push: (text: string) => void;
  /** How long a line waits for a revision, in milliseconds. */
  settleMs?: number;
}

export interface TranscriptFeed {
  /** Adds the transcriber's current text for a line. */
  line(line: TranscriptLine): void;
  /** Pushes the held line now, for the end of a session. */
  flush(): void;
  stats(): TranscriptFeedStats;
}

export function createTranscriptFeed(options: TranscriptFeedOptions): TranscriptFeed {
  const settleMs = options.settleMs ?? 800;
  const stats: TranscriptFeedStats = { pushed: 0, revised: 0 };
  let held: { index: number; text: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clear() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function send() {
    clear();
    if (!held) return;
    const text = held.text;
    held = null;
    stats.pushed += 1;
    options.push(text);
  }

  function wait() {
    clear();
    timer = setTimeout(send, settleMs);
    // A held line must never keep the process alive on its own.
    timer.unref?.();
  }

  return {
    line(line: TranscriptLine) {
      const text = line.text.trim();
      if (held && held.index === line.index) {
        if (!text) return;
        held.text = text;
        stats.revised += 1;
        wait();
        return;
      }
      if (held) send();
      if (!text) return;
      held = { index: line.index, text };
      wait();
    },
    flush() {
      send();
    },
    stats() {
      return { ...stats };
    },
  };
}

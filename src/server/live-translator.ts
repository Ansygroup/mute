/**
 * The loop the live translator mode runs while the owner is talking.
 *
 * A translation takes longer than the speaker takes to say the next phrase, so a queue would fall
 * further behind with every phrase. Instead, a phrase that arrives while another is being
 * translated is merged into the next line: the listener hears everything, one line later, and the
 * lag stays near the target instead of growing. Each line reports the lag it was heard at, so a
 * slow engine shows up as a number rather than as a complaint.
 */

import type { Translator } from '../ports/translator.ts';

export interface LiveTranslatorStats {
  /** Lines that reached the listener. */
  segments: number;
  /** Phrases folded into a line that had not been translated yet. */
  merged: number;
  /** How far behind the speaker the last line was heard, in milliseconds. */
  lastLagMs: number;
}

export interface LiveTranslatorOptions {
  translator: Translator;
  /** Plays the line to the room. The signal aborts when the session stops. */
  speak: (text: string, signal?: AbortSignal) => Promise<void>;
  /** Language the owner speaks. */
  from: string;
  /** Language the listener hears. */
  to: string;
  /** Called for an engine or speech failure, so one bad line does not end the session. */
  onError?: (error: unknown) => void;
  /** Clock used for the lag, in milliseconds. */
  now?: () => number;
}

export interface LiveTranslator {
  /** Adds a phrase the speaker just finished. */
  push(text: string): void;
  /** Resolves when nothing is left to translate or speak. */
  idle(): Promise<void>;
  /** Ends the session, dropping anything not yet spoken. */
  stop(): Promise<void>;
  stats(): LiveTranslatorStats;
}

export function createLiveTranslator(options: LiveTranslatorOptions): LiveTranslator {
  const now = options.now ?? (() => Date.now());
  const stats: LiveTranslatorStats = { segments: 0, merged: 0, lastLagMs: 0 };
  let pending: { text: string; at: number } | null = null;
  let running: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let stopped = false;

  async function drain(): Promise<void> {
    // The phrases of one utterance arrive together, so the first turn of the loop waits a tick and
    // Lets them join the same line.
    await Promise.resolve();
    while (pending && !stopped) {
      const line = pending;
      pending = null;
      controller = new AbortController();
      const signal = controller.signal;
      let spoken: string;
      try {
        const result = await options.translator.translate(
          { text: line.text, from: options.from, to: options.to },
          signal,
        );
        spoken = result.text;
      } catch (error) {
        if (stopped) return;
        options.onError?.(error);
        continue;
      }
      if (stopped) return;
      if (!spoken.trim()) continue;
      stats.segments += 1;
      stats.lastLagMs = Math.round(now() - line.at);
      try {
        await options.speak(spoken, signal);
      } catch (error) {
        if (!stopped) options.onError?.(error);
      }
    }
  }

  return {
    push(text: string) {
      if (stopped || !text.trim()) return;
      if (pending) {
        pending.text = `${pending.text} ${text}`;
        stats.merged += 1;
        return;
      }
      pending = { text, at: now() };
      if (!running) {
        running = drain().finally(() => {
          running = null;
        });
      }
    },
    async idle() {
      while (running) await running;
    },
    async stop() {
      stopped = true;
      pending = null;
      controller?.abort();
      while (running) await running;
    },
    stats() {
      return { ...stats };
    },
  };
}

/**
 * One conversation, two directions, one speaker at a time.
 *
 * The owner talks to a client and the client talks back, so the same room needs both directions.
 * Only one of them may be live: if the client starts talking while the line for the client is still
 * being prepared, the client would hear the owner's sentence after starting their own. Turning the
 * session around therefore ends the line in flight, and the new direction starts clean.
 */

import type { Translator } from '../ports/translator.ts';
import { createLiveTranslator, type LiveTranslatorStats } from './live-translator.ts';

/** Whose turn it is: the owner speaks to the client, or the client speaks to the owner. */
export type LiveDirection = 'client' | 'owner';

export interface LiveSessionStats extends LiveTranslatorStats {
  /** How many times the session was turned around. */
  turns: number;
}

export interface LiveSessionOptions {
  translator: Translator;
  /** Plays a line to the room. The signal aborts when the session stops or turns around. */
  speak: (text: string, signal?: AbortSignal) => Promise<void>;
  /** Language the owner speaks and hears. */
  ownerLanguage: string;
  /** Language the client speaks and hears. */
  clientLanguage: string;
  /** Called for an engine or speech failure, so one bad line does not end the conversation. */
  onError?: (error: unknown) => void;
  /** Clock used for the lag, in milliseconds. */
  now?: () => number;
}

export interface LiveSession {
  /** Adds what was just said in the direction that is active. */
  push(text: string): void;
  /** Turns the conversation around, dropping the line that was being prepared. */
  turnTo(direction: LiveDirection): Promise<void>;
  /** Resolves when nothing is left to translate or speak. */
  idle(): Promise<void>;
  /** Ends the session in both directions. */
  stop(): Promise<void>;
  stats(): LiveSessionStats;
}

export function createLiveSession(options: LiveSessionOptions): LiveSession {
  const stats: LiveSessionStats = { segments: 0, merged: 0, lastLagMs: 0, turns: 0 };
  let direction: LiveDirection = 'client';
  let stopped = false;

  function start(active: LiveDirection) {
    const toClient = active === 'client';
    return createLiveTranslator({
      translator: options.translator,
      speak: options.speak,
      from: toClient ? options.ownerLanguage : options.clientLanguage,
      to: toClient ? options.clientLanguage : options.ownerLanguage,
      onError: options.onError,
      now: options.now,
    });
  }

  let live = start(direction);

  function collect() {
    const inner = live.stats();
    stats.segments += inner.segments;
    stats.merged += inner.merged;
    if (inner.segments > 0) stats.lastLagMs = inner.lastLagMs;
  }

  return {
    push(text: string) {
      if (stopped) return;
      live.push(text);
    },
    async turnTo(next: LiveDirection) {
      if (stopped || next === direction) return;
      const previous = live;
      await previous.stop();
      collect();
      direction = next;
      stats.turns += 1;
      live = start(direction);
    },
    async idle() {
      await live.idle();
    },
    async stop() {
      stopped = true;
      await live.stop();
      collect();
    },
    stats() {
      const inner = live.stats();
      return {
        segments: stats.segments + inner.segments,
        merged: stats.merged + inner.merged,
        lastLagMs: inner.segments > 0 ? inner.lastLagMs : stats.lastLagMs,
        turns: stats.turns,
      };
    },
  };
}

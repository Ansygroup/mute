/**
 * How every card a turn sends ended up: which type it was, and whether the validator took it.
 *
 * Measured 2026-12-10: the spelled-out card schema costs 15,315 of the 16,314 characters that
 * send_message adds to a request, so the shapes are now a reference and the model builds a card
 * from field names. That trade is only safe while its cost is visible, so every card is counted
 * here, and a card the validator refused is counted as `card_failed` and sent as plain text
 * rather than taking the whole reply down with it.
 */
export type CardOutcome = 'ok' | 'card_failed';

/**
 * A card the validator refused, then a later card of the same type the turn sent that passed:
 * the correction path earning its cost. Counted apart from a plain `ok` because the two answer
 * different questions, and the one that decides whether a referenced card stays is the pair.
 */
export interface CardTally {
  ok: number;
  card_failed: number;
  card_failed_recovered: number;
}

const tallies = new Map<string, CardTally>();

const refused = new Set<string>();

export function recordCard(type: string, outcome: CardOutcome): void {
  const tally = tallies.get(type) ?? { ok: 0, card_failed: 0, card_failed_recovered: 0 };
  if (outcome === 'ok') {
    // The first card of this type that passes after a refusal is the correction working.
    if (refused.delete(type)) tally.card_failed_recovered += 1;
    else tally.ok += 1;
  } else {
    refused.add(type);
    tally.card_failed += 1;
  }
  tallies.set(type, tally);
}

/** A copy, so a reader cannot change the counts it is reporting. */
export function cardStats(): Record<string, CardTally> {
  return Object.fromEntries([...tallies].map(([type, tally]) => [type, { ...tally }]));
}

export function resetCardStats(): void {
  tallies.clear();
  refused.clear();
}

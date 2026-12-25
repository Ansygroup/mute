/**
 * The cost gate in front of an orchestrated run: reserve before spending.
 *
 * A ceiling checked after a worker answers can only stop the next worker; with several
 * workers in flight the run overshoots by all of them. Here every worker reserves its
 * estimated dollars, calls and tokens before it starts, settles against what it actually
 * spent, and a reservation that would pass any ceiling is refused before a turn exists.
 * Unknown cost is not zero cost: a worker that cannot be priced fails the gate closed.
 * A result counts as done only with evidence attached; "done" without evidence is a
 * claim, and the gate reports it as unverified instead of believing it.
 */

export interface CostCeilings {
  /** Dollars the whole run may spend. Zero means free-only: any priced work is refused. */
  dollars: number;
  /** Model calls the whole run may make. */
  calls: number;
  /** Tokens the whole run may spend. */
  tokens: number;
}

export interface CostEstimate {
  dollars: number;
  calls: number;
  tokens: number;
}

export interface Reservation {
  id: string;
  estimate: CostEstimate;
}

export interface EvidenceResult {
  status: 'done' | 'unverified';
  reason?: string;
}

const valid = (value: number): boolean => Number.isFinite(value) && value >= 0;

export class CostGate {
  readonly #ceilings: CostCeilings;
  #reserved: CostEstimate = { dollars: 0, calls: 0, tokens: 0 };
  #spent: CostEstimate = { dollars: 0, calls: 0, tokens: 0 };
  #open = new Map<string, CostEstimate>();
  #stopped: string | undefined;

  constructor(ceilings: CostCeilings) {
    this.#ceilings = ceilings;
  }

  /** Stops the run: no new reservation is granted after this, whatever the budget says. */
  stop(reason: string): void {
    this.#stopped ??= reason;
  }

  get stopped(): string | undefined {
    return this.#stopped;
  }

  spent(): CostEstimate {
    return { ...this.#spent };
  }

  /** Reserves one worker's estimated cost, or throws before anything is spent. */
  reserve(id: string, estimate: CostEstimate): Reservation {
    if (this.#stopped) throw new Error(`The run was stopped: ${this.#stopped}`);
    if (!valid(estimate.dollars) || !valid(estimate.calls) || !valid(estimate.tokens))
      throw new Error(`Worker ${id} has no usable cost estimate, so it was not started.`);
    if (this.#open.has(id)) throw new Error(`Worker ${id} already holds a reservation.`);
    const next: CostEstimate = {
      dollars: this.#spent.dollars + this.#reserved.dollars + estimate.dollars,
      calls: this.#spent.calls + this.#reserved.calls + estimate.calls,
      tokens: this.#spent.tokens + this.#reserved.tokens + estimate.tokens,
    };
    for (const key of ['dollars', 'calls', 'tokens'] as const) {
      if (next[key] > this.#ceilings[key])
        throw new Error(
          `Worker ${id} would take the run to ${next[key]} ${key}, over its ceiling of ${this.#ceilings[key]}, so it was not started.`,
        );
    }
    this.#open.set(id, estimate);
    this.#reserved = {
      dollars: this.#reserved.dollars + estimate.dollars,
      calls: this.#reserved.calls + estimate.calls,
      tokens: this.#reserved.tokens + estimate.tokens,
    };
    return { id, estimate };
  }

  /** Settles a reservation against actual spend; unmeasurable spend stops the run. */
  settle(reservation: Reservation, actual: CostEstimate | undefined): void {
    const held = this.#open.get(reservation.id);
    if (!held) throw new Error(`Worker ${reservation.id} settled without a reservation.`);
    this.#open.delete(reservation.id);
    this.#reserved = {
      dollars: this.#reserved.dollars - held.dollars,
      calls: this.#reserved.calls - held.calls,
      tokens: this.#reserved.tokens - held.tokens,
    };
    if (
      actual === undefined ||
      !valid(actual.dollars) ||
      !valid(actual.calls) ||
      !valid(actual.tokens)
    ) {
      this.stop(`worker ${reservation.id} reported no measurable cost`);
      throw new Error(
        `Worker ${reservation.id} reported no measurable cost, so the run cannot price itself and stops.`,
      );
    }
    this.#spent = {
      dollars: this.#spent.dollars + actual.dollars,
      calls: this.#spent.calls + actual.calls,
      tokens: this.#spent.tokens + actual.tokens,
    };
  }

  /** Releases a reservation whose worker never ran, spending nothing. */
  release(reservation: Reservation): void {
    const held = this.#open.get(reservation.id);
    if (!held) return;
    this.#open.delete(reservation.id);
    this.#reserved = {
      dollars: this.#reserved.dollars - held.dollars,
      calls: this.#reserved.calls - held.calls,
      tokens: this.#reserved.tokens - held.tokens,
    };
  }
}

/**
 * Done means evidenced: at least one evidence reference (a file, a test run, a diff)
 * and no verifier objection. Anything else is reported unverified, never upgraded.
 */
export function evidenceGate(result: {
  summary: string;
  evidence?: readonly string[];
  verifierObjection?: string;
}): EvidenceResult {
  if (result.verifierObjection)
    return { status: 'unverified', reason: `Verifier objected: ${result.verifierObjection}` };
  const evidence = (result.evidence ?? []).filter((entry) => entry.trim().length > 0);
  if (evidence.length === 0)
    return { status: 'unverified', reason: 'The worker reported done without evidence.' };
  if (!result.summary.trim())
    return { status: 'unverified', reason: 'The worker left evidence but no summary.' };
  return { status: 'done' };
}

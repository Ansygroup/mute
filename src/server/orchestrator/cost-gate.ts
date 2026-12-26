/**
 * The cost gate in front of an orchestrated run: reserve before spending.
 *
 * A ceiling checked after a worker answers can only stop the next worker; with several
 * workers in flight the run overshoots by all of them. Here every worker reserves its
 * estimated dollars, calls and tokens before it starts, settles against what it actually
 * spent, and a reservation that would pass any ceiling is refused before a turn exists.
 * Unknown cost is not zero cost: a worker that cannot be priced fails the gate closed.
 * The ceilings bound what may start, not what a running worker finally spends: a settle
 * that lands past a ceiling is recorded as spent and stops the gate, so no further
 * worker starts, but the finished worker's result is not rewritten. Evidence is
 * reported, not enforced here: `evidenceGate` calls a result without evidence
 * unverified, and the caller lists it in `unverified`; the dispatcher's own report
 * status is unchanged, so consumers must check that list.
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

import type { TurnActivity } from './wire.ts';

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
    // A NaN ceiling never refuses (`next > NaN` is false) and a negative one refuses
    // everything for the wrong reason; neither is a ceiling a caller may mean. The
    // route validates its request, but direct caller use must fail closed too.
    for (const key of ['dollars', 'calls', 'tokens'] as const) {
      if (!valid(ceilings[key]))
        throw new Error(
          `The ${key} ceiling is ${ceilings[key]}, not a finite number of zero or more, so the run was not started.`,
        );
    }
    // Copy: a caller mutating its object afterwards must not move the ceilings.
    this.#ceilings = { ...ceilings };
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
    // Copy: the held estimate is the accounting record; mutating the caller's
    // object (or the returned reservation) must not change what settle releases.
    const held = { ...estimate };
    this.#open.set(id, held);
    this.#reserved = {
      dollars: this.#reserved.dollars + held.dollars,
      calls: this.#reserved.calls + held.calls,
      tokens: this.#reserved.tokens + held.tokens,
    };
    return { id, estimate: { ...held } };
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
    // Actuals may pass a ceiling: the ceiling bounded the estimate that let the
    // worker start, not the spend it finally reported. Record the spend honestly
    // and stop the gate with the reason named, so the next reserve is refused as
    // stopped instead of starting more work past the ceiling. Settling does not
    // throw here: the worker finished, and throwing would turn its result into a
    // failed attempt and invite a retry the stopped gate would refuse anyway.
    for (const key of ['dollars', 'calls', 'tokens'] as const) {
      if (this.#spent[key] > this.#ceilings[key])
        this.stop(
          `worker ${reservation.id} settled at ${this.#spent[key]} ${key}, over its ceiling of ${this.#ceilings[key]}`,
        );
    }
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
 * Evidenced means at least one evidence reference (a file, a test run, a diff) and
 * no verifier objection. Anything else is reported unverified, never upgraded; this
 * verdict does not change the dispatcher's report status, so a consumer that only
 * reads that status has not checked evidence.
 */
export function evidenceGate(result: {
  summary: string;
  evidence?: readonly string[];
  verifierObjection?: string;
  /** What the turn recorded it did. A reference that resolves against none of it is a claim. */
  did?: readonly TurnActivity[];
  /** How a reference is matched; the default reads the recorded events. */
  resolves?: (reference: string, did: readonly TurnActivity[]) => boolean;
}): EvidenceResult {
  if (result.verifierObjection)
    return { status: 'unverified', reason: `Verifier objected: ${result.verifierObjection}` };
  const evidence = (result.evidence ?? []).filter((entry) => entry.trim().length > 0);
  if (evidence.length === 0)
    return { status: 'unverified', reason: 'The worker reported done without evidence.' };
  if (!result.summary.trim())
    return { status: 'unverified', reason: 'The worker left evidence but no summary.' };
  const did = result.did ?? [];
  const resolves = result.resolves ?? referenceNamesRecordedActivity;
  const unresolved = evidence.filter((entry) => !resolves(entry, did));
  if (unresolved.length)
    return {
      status: 'unverified',
      reason: `The worker named evidence its turn does not show: ${unresolved.join(', ')}. The turn recorded ${
        did.length ? did.map((event) => event.type).join(', ') : 'no events'
      }.`,
    };
  return { status: 'done' };
}

/**
 * Whether a reference names something the turn recorded. The worker's sentence about itself is not
 * the record: the record is what the runtime wrote down, so a reference resolves when the recorded
 * detail or summary contains it - the file a tool call wrote, the command it ran, the test it
 * started.
 *
 * Three rules keep this from accepting a word instead of a fact:
 *
 * - The event's `type` is not a candidate. Types are ordinary words - step, thought, final, intent,
 *   retry - so a reference of "step" would resolve against any turn at all, and the gate would have
 *   stopped accepting any sentence while still accepting a single word.
 * - The record must contain the reference, never the other way round. Containment in both
 *   directions lets a short recorded summary satisfy a long claim, which is the claim being
 *   believed rather than checked.
 * - A reference of one word is refused outright. A bare word names no file, no command and no
 *   test, so there is nothing for the record to contain; a real reference is a path, a command or
 *   a line with something in it.
 */
export function referenceNamesRecordedActivity(
  reference: string,
  did: readonly TurnActivity[],
): boolean {
  const named = reference.trim().toLowerCase();
  // A reference has to look like a fact: a path, a command, or a line with something in it. A bare
  // word names nothing the record could contain, and refusing it here is what stops "step" from
  // being evidence.
  if (!/[./]/.test(named) && !named.includes(' ')) return false;
  return did.some((event) =>
    [event.detail, event.summary]
      .filter((value): value is string => typeof value === 'string')
      .some((value) => value.toLowerCase().includes(named)),
  );
}

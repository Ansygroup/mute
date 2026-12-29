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
import type { EvidenceResult, ResolvedEvidence } from './accounting.ts';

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
 * Evidenced means at least one evidence reference (a file, a test run, a diff) that resolves to a
 * recorded event which succeeded, and no verifier objection. Anything else is reported unverified,
 * never upgraded; this verdict does not change the dispatcher's report status, so a consumer that
 * only reads that status has not checked evidence.
 */
export function evidenceGate(result: {
  summary: string;
  evidence?: readonly string[];
  verifierObjection?: string;
  /** What the turn recorded it did. A reference that resolves against none of it is a claim. */
  did?: readonly TurnActivity[];
  /** How a reference is matched; the default reads the recorded events. */
  resolve?: (reference: string, did: readonly TurnActivity[]) => ResolvedEvidence | undefined;
}): EvidenceResult {
  if (result.verifierObjection)
    return { status: 'unverified', reason: `Verifier objected: ${result.verifierObjection}` };
  const evidence = (result.evidence ?? []).filter((entry) => entry.trim().length > 0);
  if (evidence.length === 0)
    return { status: 'unverified', reason: 'The worker reported done without evidence.' };
  if (!result.summary.trim())
    return { status: 'unverified', reason: 'The worker left evidence but no summary.' };
  const did = result.did ?? [];
  const resolve = result.resolve ?? resolveRecordedActivity;
  const resolved: ResolvedEvidence[] = [];
  const missing: string[] = [];
  for (const entry of evidence) {
    const found = resolve(entry, did);
    if (found) resolved.push(found);
    else missing.push(entry);
  }
  if (missing.length)
    return {
      status: 'unverified',
      reason: `The worker named evidence its turn does not show: ${missing.join(', ')}. The turn recorded ${
        did.length ? did.map((event) => event.type).join(', ') : 'no events'
      }.`,
      resolved,
    };
  // A reference that resolved against an event which did not succeed is not evidence of done: the
  // worker is not claiming it was inconclusive, it is claiming the thing it cites as proof. The
  // refusal names what the record says instead of the type of the event, so the reader sees the
  // outcome the gate saw rather than having to open the turn.
  const failed = resolved.filter((one) => !one.succeeded);
  if (failed.length)
    return {
      status: 'unverified',
      reason: `The worker cited ${failed
        .map((one) => `${one.detail} - ${one.outcome}`)
        .join('; ')} as evidence of done, and the record says it did not succeed.`,
      resolved,
    };
  return { status: 'done', resolved };
}

/**
 * Whether a reference names something the turn recorded and that it succeeded. The worker's sentence
 * about itself is not the record: the record is what the runtime wrote down.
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
  return resolveRecordedActivity(reference, did)?.succeeded === true;
}

/**
 * The event a reference resolved against, and whether that event succeeded.
 *
 * Resolving and succeeding are one step on purpose. A resolver that only proves the turn touched
 * what the claim names certifies the opposite of its own record: a worker that ran the tests, watched
 * them fail and wrote "all tests pass" cited something the turn really did. So the answer is not
 * "the turn has an event that names this" but "the event that names this is one that succeeded", and
 * the pair comes back so the reader sees which event that was.
 */
export function resolveRecordedActivity(
  reference: string,
  did: readonly TurnActivity[],
): ResolvedEvidence | undefined {
  const named = reference.trim().toLowerCase();
  // A reference has to look like a fact: a path, a command, or a line with something in it. A bare
  // word names nothing the record could contain, and refusing it here is what stops "step" from
  // being evidence.
  if (!/[./]/.test(named) && !named.includes(' ')) return undefined;
  const matched = did.filter((event) => namesEvent(event, named));
  if (!matched.length) return undefined;
  // Any match that succeeded is enough: the same command run red and then green is a worker that
  // fixed its own failure, and the rerun is what the claim is about. What is not enough is a
  // success somewhere else in the turn, which is why the search is over the matches.
  const succeeded = matched.find((event) => eventSucceeded(event, did));
  const chosen = succeeded ?? matched[0]!;
  return {
    reference: reference.trim(),
    detail: eventDetail(chosen),
    outcome: eventOutcome(chosen, did),
    succeeded: succeeded !== undefined,
  };
}

/** The strings a reference may match: the recorded detail, the summary, and the command it ran. */
function namesEvent(event: TurnActivity, named: string): boolean {
  return [event.detail, event.summary, event.command?.command].some(
    (value) => typeof value === 'string' && value.toLowerCase().includes(named),
  );
}

/**
 * Whether one recorded event ended in success, as the row's own fields say it. Never the prose in
 * `outcome`: that is the call's output, redacted, flattened and capped at 500 characters, with no
 * vocabulary to check, so a check on it would be parsing a sentence one layer down - the thing this
 * resolver exists to stop.
 *
 * A command is a success only at exit code 0. The row that carries the command line is the start row
 * and the exit code is on the completion, so the two are read together by call id: the start of a
 * command whose completion exited 0 is that success, and a command with no exit code on either row
 * is not a success, because nothing recorded that it worked. A non-command event - a file write -
 * carries no structured success in the row at all, so it stays presence-only: that is the limit this
 * gate names rather than papers over.
 */
function eventSucceeded(event: TurnActivity, did: readonly TurnActivity[]): boolean {
  /*
   * A row whose own type says it failed is not a success, whatever else it carries. A non-command
   * tool writes no command record, so without this a tool_failed browser row - a click that found no
   * control, detail "https://app.example/settings", outcome the sentence saying so - was presence-only
   * and certified the opposite of what it recorded. The type is the structured fact; it costs one
   * line and it is the difference between "the turn touched this" and "this worked".
   */
  if (event.type === 'tool_failed') return false;
  if (!event.command) return true;
  return exitCodeOf(event, did) === 0;
}

/** The exit code a command's rows recorded, from the completion that shares its call id. */
function exitCodeOf(event: TurnActivity, did: readonly TurnActivity[]): number | undefined {
  if (event.command?.exitCode !== undefined) return event.command.exitCode;
  if (!event.callId) return undefined;
  return did.find(
    (other) =>
      other !== event && other.callId === event.callId && other.command?.exitCode !== undefined,
  )?.command?.exitCode;
}

/** What the reader is shown as the fact: the recorded detail, the command, or the summary, in that order. */
function eventDetail(event: TurnActivity): string {
  return event.detail ?? event.command?.command ?? event.summary;
}

/** How the event ended, in the one line a reader can check against the claim above it. */
function eventOutcome(event: TurnActivity, did: readonly TurnActivity[]): string {
  if (event.command) {
    const exitCode = exitCodeOf(event, did);
    return exitCode === undefined ? 'exit unknown' : `exit ${exitCode}`;
  }
  const recorded = event.outcome?.trim();
  return recorded ? recorded : 'no outcome recorded';
}

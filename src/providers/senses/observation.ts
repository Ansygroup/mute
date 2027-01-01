/**
 * Turning a payload into an observation: the canonical form, the digest, the id.
 *
 * The digest is the only thing here that has to be exactly right. It is computed over
 * a canonical JSON encoding - keys sorted, no whitespace, undefined dropped - so two
 * machines that observe the same thing produce the same id, and an audit can recompute
 * it from the bytes rather than trusting the record.
 */
import { createHash } from 'node:crypto';
import type {
  Observation,
  Producer,
  SenseCost,
  SenseKind,
  SensePayload,
  SenseSource,
} from '../../ports/senses.ts';

/** Bumped when the canonical form changes, so old digests stay verifiable. */
export const OBSERVATION_FORMAT = 1;

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
}

/** The bytes the digest is taken over: the format, the kind, and the payload. */
export function canonicalPayload(kind: SenseKind, payload: SensePayload): string {
  return canonical({ format: OBSERVATION_FORMAT, kind, payload });
}

export function digestOf(kind: SenseKind, payload: SensePayload): string {
  return createHash('sha256').update(canonicalPayload(kind, payload)).digest('hex');
}

export function observationId(digest: string): string {
  return `obs_${digest.slice(0, 24)}`;
}

/** Rough token count for callers that spend a context window on observations. */
export function approximateTokens(payload: SensePayload): number {
  if (payload.kind === 'text') return Math.ceil(payload.text.length / 4);
  if (payload.kind === 'screen') {
    const text = payload.text ?? payload.elements.map((e) => `${e.role} ${e.name ?? ''}`).join(' ');
    return Math.ceil(text.length / 4);
  }
  return 0;
}

export interface ObservationInput<P extends SensePayload> {
  readonly kind: SenseKind;
  readonly payload: P;
  readonly source: SenseSource;
  readonly producer: Producer;
  /** When the thing was there. Defaults to now, which is right only for a live capture. */
  readonly capturedAt?: string;
  readonly cost?: Partial<SenseCost>;
  readonly lineage?: Observation['lineage'];
  readonly redactions?: Observation['redactions'];
  readonly confidence?: number;
  readonly scope?: Observation['scope'];
  readonly privacyClass?: Observation['privacyClass'];
  readonly escalationReason?: string;
}

/** Build one observation, filling the id, digest, times and cost. */
export function makeObservation<P extends SensePayload>(
  input: ObservationInput<P>,
  now: Date = new Date(),
): Observation<P> {
  const observedAt = now.toISOString();
  const capturedAt = input.capturedAt ?? observedAt;
  const digest = digestOf(input.kind, input.payload);
  const cost: SenseCost = {
    wallMs: input.cost?.wallMs ?? 0,
    ...(input.cost?.bytes !== undefined ? { bytes: input.cost.bytes } : {}),
    ...(input.cost?.peakRssMb !== undefined ? { peakRssMb: input.cost.peakRssMb } : {}),
    tokens: input.cost?.tokens ?? approximateTokens(input.payload),
  };
  return {
    id: observationId(digest),
    kind: input.kind,
    payload: input.payload,
    source: input.source,
    producer: input.producer,
    capturedAt,
    observedAt,
    digest,
    cost,
    ...(input.lineage ? { lineage: input.lineage } : {}),
    ...(input.redactions ? { redactions: input.redactions } : {}),
    ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
    ...(input.scope ? { scope: input.scope } : {}),
    ...(input.privacyClass ? { privacyClass: input.privacyClass } : {}),
    ...(input.escalationReason ? { escalationReason: input.escalationReason } : {}),
  };
}

/** An observation as it travels between devices, with its format version. */
export interface WireObservation {
  readonly format: typeof OBSERVATION_FORMAT;
  readonly observation: Observation;
}

export function toWire(observation: Observation): WireObservation {
  return { format: OBSERVATION_FORMAT, observation };
}

export class ObservationIntegrityError extends Error {
  constructor(
    readonly id: string,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`observation ${id} does not match its digest (expected ${expected}, got ${actual})`);
    this.name = 'ObservationIntegrityError';
  }
}

/**
 * Read an observation that came from another device and check it is the one it claims
 * to be. A provider on a phone is still a provider; a rewritten observation is not.
 */
export function fromWire(wire: WireObservation): Observation {
  if (wire.format !== OBSERVATION_FORMAT) {
    throw new Error(`unsupported observation format ${String(wire.format)}`);
  }
  const observation = wire.observation;
  const actual = digestOf(observation.kind, observation.payload);
  if (actual !== observation.digest || observationId(actual) !== observation.id) {
    throw new ObservationIntegrityError(observation.id, observation.digest, actual);
  }
  return observation;
}

/**
 * The registry: one door, many providers.
 *
 * A caller says what kind of thing it wants and where the thing is. The registry finds
 * a provider that can do it here, asks whether it is actually available, runs it,
 * stamps provenance and cost, and keeps the result in the trace so a later action can
 * cite it. Nothing above this file names a provider.
 */
import type {
  Availability,
  CaptureRequest,
  HearRequest,
  ImagePayload,
  Observation,
  ReadRequest,
  ScreenPayload,
  SeeRequest,
  SenseCapability,
  SenseContext,
  SensePayload,
  SenseProvider,
  SenseResult,
  SenseSource,
  Senses,
  TextPayload,
  AudioPayload,
} from '../../ports/senses.ts';
import { makeObservation } from './observation.ts';

export class SenseUnavailableError extends Error {
  constructor(
    readonly kind: string,
    readonly sourceType: string,
    readonly tried: readonly { provider: string; reason: string }[],
  ) {
    super(
      tried.length
        ? `nothing here can ${kind} from a ${sourceType}: ` +
            tried.map((t) => `${t.provider} (${t.reason})`).join(', ')
        : `nothing registered can ${kind} from a ${sourceType}`,
    );
    this.name = 'SenseUnavailableError';
  }
}

export class SenseProviderError extends Error {
  constructor(
    readonly provider: string,
    readonly cause: unknown,
  ) {
    super(`${provider} failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'SenseProviderError';
  }
}

interface Entry {
  readonly capability: SenseCapability;
  readonly probe: () => Promise<Availability>;
  readonly accepts: (source: SenseSource) => boolean;
  readonly run: (request: object, context: SenseContext) => Promise<SenseResult>;
}

/** Keep the provider's own request type while storing it in one list. */
function entry<Req extends object, P extends SensePayload>(provider: SenseProvider<Req, P>): Entry {
  return {
    capability: provider.capability(),
    probe: () => provider.probe(),
    accepts: (source) => provider.accepts?.(source) ?? true,
    run: (request, context) => provider.run(request as Req, context),
  };
}

/** A provider of any of the four kinds, so one list can hold them all. */
export type RegisteredSenseProvider =
  | SenseProvider<SeeRequest, ScreenPayload>
  | SenseProvider<HearRequest, AudioPayload>
  | SenseProvider<ReadRequest, TextPayload>
  | SenseProvider<CaptureRequest, ImagePayload>;

export interface SensesOptions {
  readonly providers: readonly RegisteredSenseProvider[];
  /** What this process is running on. Providers that cannot run here are skipped. */
  readonly platform: SenseCapability['platforms'][number];
  /** Ids in the order they should be tried when more than one can do the job. */
  readonly prefer?: readonly string[];
  /** How many observations the trace keeps. Old ones fall off the front. */
  readonly traceLimit?: number;
  readonly now?: () => Date;
}

class SensesImpl implements Senses {
  readonly #entries: readonly Entry[];
  readonly #platform: SensesOptions['platform'];
  readonly #prefer: readonly string[];
  readonly #traceLimit: number;
  readonly #now: () => Date;
  readonly #trace: Observation[] = [];
  readonly #byId = new Map<string, Observation>();

  constructor(options: SensesOptions) {
    this.#entries = options.providers.map((provider) =>
      entry(provider as unknown as SenseProvider<object, SensePayload>),
    );
    this.#platform = options.platform;
    this.#prefer = options.prefer ?? [];
    this.#traceLimit = options.traceLimit ?? 500;
    this.#now = options.now ?? (() => new Date());
  }

  #rank(entry: Entry): number {
    const preferred = this.#prefer.indexOf(entry.capability.id);
    const platformSpecific = entry.capability.platforms.includes('any') ? 1 : 0;
    return (preferred === -1 ? this.#prefer.length : preferred) * 2 + platformSpecific;
  }

  #candidates(kind: string, sourceType: SenseSource['type'], source: SenseSource): Entry[] {
    return this.#entries
      .filter(
        (candidate) =>
          candidate.capability.kinds.includes(kind as never) &&
          candidate.capability.sources.includes(sourceType) &&
          candidate.accepts(source) &&
          (candidate.capability.platforms.includes('any') ||
            candidate.capability.platforms.includes(this.#platform)),
      )
      .sort((a, b) => this.#rank(a) - this.#rank(b));
  }

  async #choose(
    kind: string,
    sourceType: SenseSource['type'],
    source: SenseSource,
  ): Promise<Entry> {
    const candidates = this.#candidates(kind, sourceType, source);
    const tried: { provider: string; reason: string }[] = [];
    for (const candidate of candidates) {
      const availability = await candidate.probe();
      if (availability.ready) return candidate;
      tried.push({ provider: candidate.capability.id, reason: availability.reason });
    }
    throw new SenseUnavailableError(kind, sourceType, tried);
  }

  async #run<Req extends { source: SenseSource }, P extends SensePayload>(
    kind: string,
    request: Req,
    context: SenseContext | undefined,
  ): Promise<SenseResult<P>> {
    const chosen = await this.#choose(kind, request.source.type, request.source);
    const began = performance.now();
    let result: SenseResult;
    try {
      result = await chosen.run(request, context ?? {});
    } catch (cause) {
      throw new SenseProviderError(chosen.capability.id, cause);
    }
    const wallMs = Math.max(0, performance.now() - began);
    // The registry's clock, not the provider's. Every provider keeps its own time and a
    // provider on another device can be skewed; the senses layer is the one place where
    // two observations from two providers can be ordered against each other, so this is
    // the time the record carries. `capturedAt` stays the provider's: when the thing was
    // there is not the registry's to say.
    const receivedAt = this.#now().toISOString();
    const stamped = result.observations.map((observation): Observation => ({
      ...observation,
      observedAt: receivedAt,
      cost: { ...observation.cost, wallMs: observation.cost.wallMs || Math.round(wallMs) },
    }));
    for (const observation of stamped) {
      this.#remember(observation);
    }
    return {
      observations: stamped as unknown as readonly Observation<P>[],
      cost: { ...result.cost, wallMs: result.cost.wallMs || Math.round(wallMs) },
    };
  }

  #remember(observation: Observation): void {
    this.#trace.push(observation);
    this.#byId.set(observation.id, observation);
    if (this.#trace.length > this.#traceLimit) {
      const dropped = this.#trace.shift();
      if (dropped && !this.#trace.some((kept) => kept.id === dropped.id)) {
        this.#byId.delete(dropped.id);
      }
    }
  }

  see(request: SeeRequest, context?: SenseContext): Promise<SenseResult<ScreenPayload>> {
    return this.#run<SeeRequest, ScreenPayload>('screen', request, context);
  }

  hear(request: HearRequest, context?: SenseContext): Promise<SenseResult<AudioPayload>> {
    return this.#run<HearRequest, AudioPayload>('audio', request, context);
  }

  read(request: ReadRequest, context?: SenseContext): Promise<SenseResult<TextPayload>> {
    return this.#run<ReadRequest, TextPayload>('text', request, context);
  }

  capture(request: CaptureRequest, context?: SenseContext): Promise<SenseResult<ImagePayload>> {
    return this.#run<CaptureRequest, ImagePayload>('image', request, context);
  }

  async available(): Promise<
    readonly { capability: SenseCapability; availability: Availability }[]
  > {
    const out: { capability: SenseCapability; availability: Availability }[] = [];
    for (const candidate of this.#entries) {
      out.push({ capability: candidate.capability, availability: await candidate.probe() });
    }
    return out;
  }

  trace(): readonly Observation[] {
    return [...this.#trace];
  }

  cite(id: string): Observation | undefined {
    return this.#byId.get(id);
  }
}

export function createSenses(options: SensesOptions): Senses {
  return new SensesImpl(options);
}

/** Re-exported so a provider can build its own observation without importing two files. */
export { makeObservation };

/**
 * The senses contract.
 *
 * One shape for everything Mute perceives: text, an image, a screen frame, a sound,
 * a video. A caller asks for a kind of observation and says where it comes from; it
 * does not know or care whether the work was done by a screenshot tool, a window's
 * accessibility tree, a local speech model or a remote one.
 *
 * Every observation carries four things beyond its content, and they are the reason
 * this is a contract rather than a type alias:
 *
 *   - what it is        `kind` and `payload`
 *   - where it came from `source`
 *   - when              `capturedAt` (the thing) and `observedAt` (the reading)
 *   - what produced it  `producer`, including the model and its digest when a model did
 *
 * `id` and `digest` are content-addressed, and `lineage` links a derived observation
 * back to the ones it was made from. That is what lets a later action cite the exact
 * frame it acted on instead of a description of one.
 *
 * The ports here are types only. Implementations live in `src/providers/senses/`.
 */

/** What a caller can ask for. One list, used by every provider. */
export type SenseKind = 'text' | 'image' | 'screen' | 'audio' | 'video';

/** Where a provider can run. `any` means it has no platform requirement of its own. */
export type SensePlatform = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'any';

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WindowRef {
  /** A handle the provider understands (hwnd, window id, tab id). Opaque to callers. */
  readonly handle?: string;
  readonly title?: string;
  readonly process?: string;
}

/**
 * A piece of content held outside the observation: a file on disk, a blob in the
 * object store, a frame buffer. The observation stays small and the bytes stay where
 * they belong, which is what keeps a transcript of an hour of screen use affordable.
 */
export interface BlobRef {
  /** Where the bytes are. A `file://`, `blob://` or `mute://` URI; never an inline copy. */
  readonly uri: string;
  readonly mime: string;
  readonly bytes: number;
  /** sha256 of the bytes, lowercase hex. The handle an audit can check. */
  readonly sha256: string;
}

/** Where the thing was observed. This is the part callers match on, not the provider. */
export type SenseSource =
  | { readonly type: 'screen'; readonly display?: string; readonly region?: Rect }
  | { readonly type: 'window'; readonly window: WindowRef; readonly region?: Rect }
  | { readonly type: 'camera'; readonly device?: string }
  | { readonly type: 'microphone'; readonly device?: string }
  | { readonly type: 'system-audio'; readonly device?: string }
  | { readonly type: 'file'; readonly path: string; readonly mime?: string }
  | { readonly type: 'text'; readonly origin?: string }
  | { readonly type: 'network'; readonly url?: string };

/** What produced the observation. Recorded, never inferred at read time. */
export interface Producer {
  /** Stable provider id: `eyra`, `redshot`, `bloodasr`, `file`, `inline`. */
  readonly provider: string;
  readonly version?: string;
  /** How the provider was reached. Says what a failure means: a crash, a timeout, a socket. */
  readonly transport: 'in-process' | 'mcp' | 'cli' | 'http';
  /** The machine or phone that ran it, when it is not the one the caller is on. */
  readonly device?: string;
  /** Model id when a model did the work, with its digest when the provider knows it. */
  readonly model?: string;
  readonly modelSha256?: string;
}

/** What one observation cost. Measured by the provider, filled in by the registry. */
export interface SenseCost {
  readonly wallMs: number;
  /** Bytes read, downloaded or written to produce it. */
  readonly bytes?: number;
  /** Peak resident memory of the provider process, when it is a separate process. */
  readonly peakRssMb?: number;
  /** Tokens of text, for the callers that spend a context window on observations. */
  readonly tokens?: number;
}

export interface Redaction {
  /** What was masked: `password`, `card-number`, `otp`, ... */
  readonly kind: string;
  /** Where in the payload it was, in the payload's own coordinates. */
  readonly where?: string;
  readonly reason?: string;
}

export interface TextSegment {
  readonly text: string;
  readonly atMs: number;
  readonly endMs?: number;
  readonly confidence?: number;
}

export interface TextPayload {
  readonly kind: 'text';
  readonly text: string;
  /** BCP-47 when the provider knows it. */
  readonly language?: string;
  /** Timed words or lines, when the provider produces them (speech, subtitles). */
  readonly segments?: readonly TextSegment[];
}

export interface ImagePayload {
  readonly kind: 'image';
  readonly image: BlobRef;
  readonly width?: number;
  readonly height?: number;
}

/** One control in a window's tree. The coordinates are what an action needs. */
export interface ScreenElement {
  readonly id: string;
  readonly role: string;
  readonly name?: string;
  /** A field's value, already redacted where the provider masks one. */
  readonly value?: string;
  readonly rect?: Rect;
  readonly focused?: boolean;
  readonly states?: readonly string[];
}

export interface ScreenPayload {
  readonly kind: 'screen';
  /**
   * How the window was read. `tree` is the accessibility tree (exact, cheap),
   * `ocr` is text recognised from pixels (works on canvas and video),
   * `both` is the tree with OCR used to fill its gaps.
   */
  readonly mode: 'tree' | 'ocr' | 'both';
  readonly window?: WindowRef;
  readonly elements: readonly ScreenElement[];
  /** The same reading as compact text, as the provider rendered it. */
  readonly text?: string;
  /** A picture of the same window, when the caller asked for one too. */
  readonly image?: BlobRef;
}

export interface AudioPayload {
  readonly kind: 'audio';
  readonly audio: BlobRef;
  readonly sampleRate: number;
  readonly durationMs: number;
  /** The transcript, as its own observation when it came from a separate provider. */
  readonly transcript?: Observation<TextPayload>;
  /**
   * Whether this speech was addressed to the assistant, when whoever can know says so:
   * a wake-word matcher, a push-to-talk button, a call the user started. Absent means
   * nobody decided, and `decideSpeech` treats that as not addressed.
   */
  readonly addressed?: boolean;
}

export interface VideoPayload {
  readonly kind: 'video';
  readonly video: BlobRef;
  readonly durationMs: number;
  /** Frames that were taken out of it, each a screen or image observation. */
  readonly frames?: readonly Observation<ImagePayload | ScreenPayload>[];
}

export type SensePayload = TextPayload | ImagePayload | ScreenPayload | AudioPayload | VideoPayload;

/** What an observation may be used for. */
export type SensePurpose = 'answer' | 'act' | 'record';

/**
 * What an observation is allowed to be used for, and where.
 *
 * Absent scope means: it may be used to answer and to be recorded, never to act. That is
 * the same fail-closed default the policy layer uses, so a provider that says nothing
 * about scope cannot become the reason an action was allowed.
 */
export interface SenseScope {
  readonly purposes?: readonly SensePurpose[];
  /** Apps this observation may be acted in. Absent means none. */
  readonly apps?: readonly string[];
}

/**
 * How private the content is. `secret` is for what must not leave the device: a password
 * field, a card, an identity document.
 */
export type PrivacyClass = 'public' | 'personal' | 'secret';

/** One thing perceived, in the one shape everything perceived takes. */
export interface Observation<P extends SensePayload = SensePayload> {
  /** `obs_` plus the first 24 hex of the digest. Content-addressed and stable. */
  readonly id: string;
  readonly kind: SenseKind;
  readonly payload: P;
  readonly source: SenseSource;
  readonly producer: Producer;
  /** ISO 8601 with an offset: when the thing was there, not when it was read. */
  readonly capturedAt: string;
  /** ISO 8601 with an offset: when the provider handed it over. */
  readonly observedAt: string;
  /** sha256 over the canonical form of kind and payload. */
  readonly digest: string;
  readonly cost: SenseCost;
  /** Where a derived observation came from, and what was done to it. */
  readonly lineage?: { readonly derivedFrom: readonly string[]; readonly transform?: string };
  readonly redactions?: readonly Redaction[];
  /** 0..1 when the provider has one; absent when it would be invented. */
  readonly confidence?: number;
  /** What this may be used for, and where. Absent means answer and record only. */
  readonly scope?: SenseScope;
  /** How private the content is. Absent means nobody classified it. */
  readonly privacyClass?: PrivacyClass;
  /** Why this observation was escalated instead of acted on, when it was. */
  readonly escalationReason?: string;
}

/** Whether a provider can run here, and why not when it cannot. */
export type Availability =
  { readonly ready: true } | { readonly ready: false; readonly reason: string };

/** What a provider declares about itself. Enough for the registry to route without guessing. */
export interface SenseCapability {
  readonly id: string;
  readonly kinds: readonly SenseKind[];
  /** Where it can get that kind from. A screenshot tool is not a camera. */
  readonly sources: readonly SenseSource['type'][];
  readonly platforms: readonly SensePlatform[];
  /** Things that must exist for it to run: `windows-uia`, `vulkan`, `tesseract`, a model file. */
  readonly needs: readonly string[];
  readonly transport: Producer['transport'];
  /** The cost the provider expects for an ordinary task, when it knows it. */
  readonly ordinaryCost?: SenseCost;
}

export interface SeeRequest {
  readonly source: Extract<SenseSource, { type: 'screen' | 'window' }>;
  /** `tree` for the accessibility tree, `ocr` for pixels, `both` to fill gaps. */
  readonly mode?: 'tree' | 'ocr' | 'both';
  readonly maxElements?: number;
  readonly interactiveOnly?: boolean;
  /** Ask for a picture of the same window alongside the elements. */
  readonly withImage?: boolean;
  readonly language?: string;
}

export interface HearRequest {
  readonly source: Extract<SenseSource, { type: 'microphone' | 'system-audio' | 'file' }>;
  readonly seconds?: number;
  /** Transcribe as part of the same call, when the provider can. */
  readonly transcribe?: boolean;
  readonly language?: string;
  /** Leave out sounds like "um" and accidental repeats. */
  readonly tidy?: boolean;
}

export interface ReadRequest {
  readonly source: Extract<SenseSource, { type: 'file' | 'text' | 'network' }>;
  readonly mime?: string;
  /** The most bytes to read. A caller reading a log does not want all of it. */
  readonly maxBytes?: number;
}

export interface CaptureRequest {
  readonly source: Extract<SenseSource, { type: 'screen' | 'window' | 'camera' | 'file' }>;
  readonly region?: Rect;
  readonly format?: 'png' | 'jpeg';
  readonly maxWidth?: number;
}

/** What every provider returns: the observations, and what they cost. */
export interface SenseResult<P extends SensePayload = SensePayload> {
  readonly observations: readonly Observation<P>[];
  readonly cost: SenseCost;
}

export interface SenseContext {
  /** Working directory for a provider that shells out. */
  readonly cwd?: string;
  /** Milliseconds before the call is abandoned. A provider must honour it. */
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

/**
 * A provider. One object per way of perceiving, behind one interface.
 *
 * `probe` is separate from `run` on purpose: a caller deciding whether to ask for a
 * screen frame should be able to learn that the only provider is Windows-only without
 * paying for a failed attempt, and the answer belongs in the plan, not in an error.
 */
export interface SenseProvider<Req, P extends SensePayload> {
  capability(): SenseCapability;
  probe(): Promise<Availability>;
  /**
   * Whether this provider takes this particular source, when the kind alone is not
   * enough to say. A text reader and a transcriber both take a `file`; the mime is what
   * separates them, and the registry asks before it picks.
   */
  accepts?(source: SenseSource): boolean;
  run(request: Req, context: SenseContext): Promise<SenseResult<P>>;
}

/**
 * The registry the rest of Mute talks to. It picks a provider by kind, source and
 * availability, stamps provenance and cost, and keeps the trace an action can cite.
 */
export interface Senses {
  see(request: SeeRequest, context?: SenseContext): Promise<SenseResult<ScreenPayload>>;
  hear(request: HearRequest, context?: SenseContext): Promise<SenseResult<AudioPayload>>;
  read(request: ReadRequest, context?: SenseContext): Promise<SenseResult<TextPayload>>;
  capture(request: CaptureRequest, context?: SenseContext): Promise<SenseResult<ImagePayload>>;
  /** Which providers are here, what they can do, and why any of them cannot. */
  available(): Promise<readonly { capability: SenseCapability; availability: Availability }[]>;
  /** Every observation handed out, in order. The record an action is checked against. */
  trace(): readonly Observation[];
  /** One observation by id, or undefined when it was never issued here. */
  cite(id: string): Observation | undefined;
}

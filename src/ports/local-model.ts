// The road a keyless install answers on, as the server is allowed to see it.
//
// The server needs three facts to put the road in the chain (a port, a model id and the context the
// Server is started with) and one object to read and drive (the controls). All four live here, not
// In the provider, because the chain is server code and the road is a provider: the server may read
// A port, never a provider. The constants are the contract, so they sit beside the interface rather
// Than in the registry that also holds the model's size and checksum.

/** The port the installed server listens on. Fixed so the chain entry can be static. */
export const localModelPort = 8642;

/** The id Mute sends, and the alias the server reports from `/v1/models`. */
export const localModelId = 'mute-local-4b';

/**
 * Context the server is started with.
 *
 * Measured 2026-12-24 with the real catalog and prompt: the 24 compact declarations Mute ships on
 * The free tier are 6,958 characters and the system prompt is 5,505, so a turn's fixed floor is
 * 12,463 characters, about 3,116 tokens. 16,384 leaves 13,000 tokens for the conversation, and the
 * Cache it costs is 36 layers x 8 KV heads x 128 dims x 2 x 1.06 bytes = about 1.25 GB at q8_0,
 * Against 2.5 GB at 32,768 and 4.8 GB in fp16. Halving the cache is the difference between a 4 GB
 * Model on an 8 GB laptop and a 5 GB one.
 */
export const localModelContextTokens = 16_384;

/*
 * The road on this computer, as one phase at a time. One meaning per phase, and one place that sets
 * each: `ready` is set by the probe in `install.ts` and by nothing else.
 *
 *   off           the road is not wanted.
 *   not-installed wanted, nothing installed, nothing started. Reported as `waiting`.
 *   downloading   bytes are arriving.
 *   starting      the process is being started and its model list is being polled.
 *   loading       the process is up and lists the installed model, and Mute has not yet seen it
 *                 answer. The probe is a one-token completion with its own deadline; expiry is
 *                 `failed`, not a longer `loading`, because a sentence with nothing to press is the
 *                 state this phase exists to avoid.
 *   ready         the probe answered and the process is still up. "Ready" means this road has
 *                 answered since it started, never that it started.
 *   cannot-run    the machine cannot run it. Terminal.
 *   reasoning-only it ran, and answered with reasoning and no text. Not ready to carry a turn, and
 *                 not broken: the card offers the key rather than reporting a crash.
 *   failed        it tried and stopped, or it could not answer. Terminal, and the phase that carries
 *                 the way in.
 *   unsupported   an older name for `cannot-run`, reported as `cannot-run`.
 *
 * A process that ends on its own after `ready` moves to `failed`, so a screen cannot keep saying a
 * road is answering when nothing is there to answer.
 */
export type LocalModelState =
  | 'off'
  | 'unsupported'
  | 'cannot-run'
  | 'not-installed'
  | 'downloading'
  | 'starting'
  | 'loading'
  | 'ready'
  | 'reasoning-only'
  | 'failed';

export interface LocalModelStatus {
  state: LocalModelState;
  /** What the owner reads. Present for every state except `ready`. */
  message?: string;
  /** False until the server has answered Mute's own request. */
  ready: boolean;
  model: { id: string; name: string; license: string; bytes: number };
  /** What the install downloads in total, model and server. */
  downloadBytes: number;
  /** Where the files are, so the settings page can offer the space back. */
  directory: string;
}

export interface LocalModelControls {
  /** The switch, so a caller can leave the road out of the chain without reading the environment. */
  readonly enabled: boolean;
  status(): LocalModelStatus;
  /** Downloads what is missing and starts the server. Safe to call twice. */
  prepare(): Promise<LocalModelStatus>;
  /** Stops the server and deletes the model and the server binary. */
  uninstall(): Promise<{ freedBytes: number }>;
  close(): Promise<void>;
}

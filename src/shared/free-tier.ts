/**
 * Endpoints of the free tier: the anonymous tier, local models and the keyed free
 * providers of `freeTierChain` (`src/server/free-tier/providers.ts`). Their request
 * budget is small (Groq's free tier rejects a request above 8000 tokens per minute),
 * so the runtime keeps tool declarations compact for them.
 */
export const freeTierBaseUrls = [
  // Keyless anonymous tier.
  'https://text.pollinations.ai/openai',
  // Local models: the user's own hardware, no quota. The second one is the model Mute installs and
  // Runs itself, on `localModelPort` in `src/ports/local-model.ts`; the literal is here because this
  // File may only read `shared`, and `tests/pi.test.ts` fails if the chain's own address stops being
  // Recognised, which is what catches a port that changes without this line.
  'http://127.0.0.1:11434/v1',
  'http://127.0.0.1:8642/v1',
  // Local free-tier gateway.
  'http://127.0.0.1:3001/v1',
  'http://127.0.0.1:3000/v1/free-tier',
  // Keyed free providers.
  'https://api.groq.com/openai/v1',
  // Cloudflare Workers AI and Regolo are free-tier endpoints even though neither
  // Is in `freeTierChain` today (both are out for reasons recorded in
  // `src/server/free-tier/providers.ts`). A free-tier endpoint this list does not
  // Recognise misses the compact tool schema and runs into the provider's
  // Per-minute token cap, so a provider coming back should not also have to
  // Remember this list. Cloudflare's path carries an account id, so it is matched
  // By the pattern below instead of a fixed URL.
  'https://api.regolo.ai/v1',
  'https://generativelanguage.googleapis.com/v1beta',
  'https://generativelanguage.googleapis.com/v1beta/openai',
  'https://openrouter.ai/api/v1',
  'https://integrate.api.nvidia.com/v1',
  'https://flm.stonech.at/v1',
  'https://api.cohere.ai/compatibility/v1',
] as const;

/**
 * Endpoints whose path carries an account id, so no fixed URL can name them. Each
 * pattern still has to match the whole host and the whole path.
 */
const freeTierPatterns = [
  // Cloudflare Workers AI: `/accounts/<id>/ai/v1`.
  { host: 'api.cloudflare.com', path: /^\/client\/v4\/accounts\/[^/]+\/ai\/v1$/ },
] as const;

/**
 * The local gateway the app itself calls: `<loopback>:<port>/v1/free-tier`. Measured 2026-12-09
 * on a live app turn: the connection pointed here, this list did not recognise it, and the turn
 * carried full declarations, `send_message` alone 16,262 characters of a 47,445-character request.
 * A loopback host serves the owner's own machine, so it carries no provider quota to protect.
 */
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Row 0: no key at all, and the free road refuses the size.
 *
 * The binding constraint here is the missing key, not the length. Nothing this person could shorten
 * fits in the free road's ceiling, so "your request was 4,990 characters" would invite an action
 * that cannot succeed, which is the same defect as "try again in five minutes" in better-sounding
 * words. So the sentence names the key and the local model first, and gives the road's ceiling as
 * the second clause: it is why the free road refused, not an instruction.
 */
export function noKeyForSizeBody(
  largest: { name: string; requestChars: number } | undefined,
  local: boolean,
) {
  const road = largest
    ? `The free road takes ${largest.requestChars} characters, so a request this size cannot go through it.`
    : 'The free roads take less than this request, so it cannot go through them.';
  return {
    error: {
      message: `No provider that can answer is available without a key: add a key in Settings${
        local ? ', or use the local model' : ''
      }. ${road}`,
      type: 'service_unavailable',
      code: 'no_key',
    },
  };
}

/**
 * What the owner reads when the request is larger than every road the free tier has.
 *
 * This is not a provider being busy, and it must never say so: nothing about waiting changes the
 * size of a request, so "try again in five minutes" sends the person to wait for a condition that
 * will never come. Measured 2026-12-24 on a keyless build: the request was 4,990 characters, the
 * only keyless road takes 27, and the app said every provider was busy.
 */

/**
 * The size half of a refusal, so every sentence that names the size names it the same way. The
 * largest road is named only when one publishes a ceiling: a number nobody measured is worse than
 * no number, because it reads like a measurement.
 */
export function sizeRefusalPhrase(
  chars: number,
  largest?: { name: string; requestChars: number },
): string {
  const size = chars.toLocaleString('en-US');
  return largest
    ? `${size} characters, and the largest free road, ${largest.name}, takes ${largest.requestChars}`
    : `${size} characters, and no free road takes one that large`;
}

/**
 * What the owner reads when the size could not be read at all.
 *
 * Not a size refusal and not a busy road: the request was never measured, so nothing here may name
 * a ceiling it did not exceed. The alternative - treating the unreadable shape as zero - is a gate
 * that cannot see reporting that it saw nothing, which is the defect this whole path exists to fix.
 */
export function unreadableSizeBody(reason: string) {
  return {
    error: {
      message: `That request could not be measured (${reason}), so it was not sent. A request this endpoint cannot read is not a request of no size, and sending it blind would spend a road that cannot take it.`,
      type: 'request_too_large',
      code: 'unreadable_size',
    },
  };
}

/**
 * Row 0c: no road refused the length, and every road refused the fit.
 *
 * A token budget is not a length and not a missing key: the request is bigger than what the road
 * processes in its window, which the size filter never records because that filter reads
 * `requestChars` alone. Measured on main 2027-01-02: a chain whose only road publishes
 * `tokensPerMinute` and no character ceiling left nothing to try, and the owner read that no
 * provider that may see the conversation was available and to add a key. Neither was the cause.
 * The reason `requestFit` produced is quoted as it stands, so the sentence cannot drift from the
 * check that fired.
 */
export function noFitBody(reasons: readonly string[]) {
  return {
    error: {
      message: `Nothing was sent: no free road can take this request as it stands (${reasons.join(
        '; ',
      )}). Shorten the message, or add a key in Settings for a road with more room.`,
      type: 'request_too_large',
      code: 'no_fit',
    },
  };
}

export function sizeRefusalBody(chars: number, largest?: { name: string; requestChars: number }) {
  return {
    error: {
      message: `That request was ${sizeRefusalPhrase(chars, largest)}, so it was not sent. Add a key in Settings, shorten the message, or attach the content as a file and ask again.`,
      type: 'request_too_large',
      code: 'too_large',
    },
  };
}

/**
 * Some roads refused the size, and the roads that fit are busy.
 *
 * Both halves are true and neither one alone is the answer: waiting clears the road that fits and
 * does nothing about the size, and shortening the message gives the next turn a road that is not
 * cooling. The wait is quoted only when the provider named it (`wait` is absent otherwise), because
 * our own cooldown default is a guess about a window nobody announced, and "about five minutes"
 * invented is the defect this sentence exists to fix, in better-sounding words.
 */
export function sizeRefusalWhileBusyBody(
  chars: number,
  largest: { name: string; requestChars: number } | undefined,
  wait: { minutes: number } | undefined,
) {
  return {
    error: {
      message: `That request was ${sizeRefusalPhrase(chars, largest)}, so the roads that could have answered it will refuse it however long you wait. ${
        wait
          ? `The road that fits is busy right now and is free again in about ${wait.minutes} minute${wait.minutes === 1 ? '' : 's'}.`
          : 'The road that fits is in use right now and will clear on its own.'
      } Shorten the message, or attach the content as a file, to give the next turn another road.`,
      type: 'service_unavailable',
      code: 'too_large_busy',
    },
  };
}

/**
 * Whether an endpoint is a free-tier endpoint. Compares host and path after
 * normalisation (lowercase host, trailing slashes removed) and requires a full
 * match, so a paid endpoint that merely shares a prefix is never treated as free.
 */
export function isFreeTierBaseUrl(value: unknown, ownOrigin?: string): boolean {
  if (typeof value !== 'string' || !value) return false;
  const normalize = (url: string): string | undefined => {
    try {
      const parsed = new URL(url);
      return `${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`;
    } catch {
      return undefined;
    }
  };
  const target = normalize(value);
  if (target === undefined) return false;
  if (freeTierBaseUrls.some((known) => normalize(known) === target)) return true;
  const parsed = new URL(value);
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.replace(/\/+$/, '');
  if (loopbackHosts.has(parsed.hostname.toLowerCase()) && path === '/v1/free-tier') return true;
  // The gateway's own OpenAI-compatible rail. Measured 2026-12-08: a connection pointed at the app's own address `/v1` was not recognised, so it got 31,629 characters of tools against a 16,000 cap and every turn ended 503 with "no provider can serve". The address is the origin the app answers on, taken from its network config, so a different port stays what it is.
  if (ownOrigin !== undefined) {
    try {
      if (new URL(ownOrigin).origin === parsed.origin && path === '/v1') return true;
    } catch {
      // An own origin that does not parse adds no free endpoint.
    }
  }
  return freeTierPatterns.some((pattern) => pattern.host === host && pattern.path.test(path));
}

/**
 * The model each free tier documents for chat, and whether that tier uses what it
 * receives to train. Kept here rather than in the router so the web client can name
 * the same default the server picks; `tests/free-tier-default.test.ts` fails if this
 * drifts from `freeTierChain`.
 */
export const freeTierDefaults: ReadonlyArray<{
  provider: string;
  model: string;
  fallback?: string;
  trainsOnPrompts: boolean;
  /** The most one request may carry, in tokens, when the tier documents a cap. */
  requestTokens?: number;
}> = [
  {
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    fallback: undefined,
    trainsOnPrompts: false,
  },
  {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    fallback: undefined,
    trainsOnPrompts: true,
  },
  {
    provider: 'openrouter',
    model: 'meta/muse-ember-1.1:free',
    fallback: undefined,
    trainsOnPrompts: false,
  },
];

/** Connection providers that serve a tier under another name. */
const freeTierAliases: Record<string, string> = { google: 'gemini', 'google-vertex': 'gemini' };

/**
 * The model to pick by default on a connection, or undefined when the provider must
 * not be a default at all. A tier that trains on prompts is never chosen for the
 * owner: it stays an explicit choice with the warning shown before it is enabled.
 */
export function freeTierDefaultModel(provider: string, available: readonly string[]) {
  const name = freeTierAliases[provider] ?? provider;
  const entry = freeTierDefaults.find((item) => item.provider === name);
  if (!entry || entry.trainsOnPrompts) return undefined;
  return freeTierModelsFor(entry).find((model) => available.includes(model));
}

/** The models a tier offers, strongest first, from the entry that documents them. */
export function freeTierModelsFor(entry: { model: string; fallback?: string }): string[] {
  return [entry.model, entry.fallback].filter(
    (model): model is string => typeof model === 'string',
  );
}

/** Every model a silent fallback may use on a provider, strongest first. */
export function freeTierFallbackModels(provider: string): string[] {
  const name = freeTierAliases[provider] ?? provider;
  const entry = freeTierDefaults.find((item) => item.provider === name);
  return entry && !entry.trainsOnPrompts ? freeTierModelsFor(entry) : [];
}

/** Whether a provider's free tier uses the conversation for training. */
export function freeTierTrainsOnPrompts(provider: string) {
  const name = freeTierAliases[provider] ?? provider;
  return freeTierDefaults.some((item) => item.provider === name && item.trainsOnPrompts);
}

/** The most one request may carry on this provider's free tier, in tokens, when it caps one. */
export function freeTierPromptTokens(provider: string) {
  const name = freeTierAliases[provider] ?? provider;
  return freeTierDefaults.find((item) => item.provider === name)?.requestTokens;
}

/**
 * What the models page says about the stored free-tier choice. The free endpoint is a shared
 * service outside the machine, so the page names it and says where the words go before the owner
 * turns it on, and offers the way off as plainly as the way on.
 */
export const freeTierSettings = {
  name: 'Free endpoint',
  // Measured 2026-12-21: the shared endpoint answers a 27-character message and refuses 39, 53, 65,
  // 113, 200 and 4,451 with a 400 that names a model rather than the length. It cannot carry a real
  // Turn, so it is a hidden last resort and the page says what it can actually do.
  note: 'Answers only very short messages, without a key, through a shared free service at text.pollinations.ai outside this machine. A key from Groq answers a real conversation.',
  on: 'Use the free endpoint for very short messages',
  off: 'Turn off',
} as const;

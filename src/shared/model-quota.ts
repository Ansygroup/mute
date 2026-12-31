export interface ModelFailureSummary {
  kind:
    | 'credits_depleted'
    | 'zero_quota'
    | 'daily_quota'
    | 'tpm_limit'
    | 'rate_limit'
    // The turn ran on the model Mute runs on this computer, and it did not answer. Not a provider
    // limit and not a network fault the owner can wait out.
    | 'local_model';
  title: string;
  guidance: string;
  model?: string;
  status?: string;
  details: string;
}

/**
 * The sentence a failed turn on the model Mute runs here leads with.
 *
 * The card is built from the message text, and the record's own bit does not cross that wire, so
 * the fact has to travel in words. Without it a local-road failure matched none of the shapes
 * below and the owner got no card at all: the one road whose fix is a key on this machine read as
 * silence, which is the defect this whole road keeps producing.
 */
export const localModelFailureLead = 'The model on this computer did not answer.';

/** What the owner reads when that model failed: the fact first, the provider's words after it. */
export function localRoadFailureText(text: string) {
  const cause = text.trim();
  return cause ? `${localModelFailureLead} ${cause}` : localModelFailureLead;
}

function formatRetryDelay(retryAfterMs?: number) {
  const seconds = (retryAfterMs ?? 0) / 1000;
  if (!seconds) return '';
  const amount =
    seconds < 60
      ? Math.ceil(seconds)
      : seconds < 3600
        ? Math.ceil(seconds / 60)
        : seconds < 172800
          ? Math.ceil(seconds / 3600)
          : Math.ceil(seconds / 86400);
  const unit =
    seconds < 60 ? 'second' : seconds < 3600 ? 'minute' : seconds < 172800 ? 'hour' : 'day';
  return `about ${amount} ${unit}${amount === 1 ? '' : 's'}`;
}

export function modelFailureAdvice(text: string) {
  const quota = modelQuotaFailure(text);
  if (quota?.kind === 'credits_depleted')
    return 'This account has no prepayment credits. Add credits with the provider or choose another connection.';
  if (quota?.kind === 'zero_quota')
    return 'This account has no quota for this model. Check its access or choose another model.';
  const oversized = text.match(
    /\brequest too large\b.{0,250}?\btokens per minute\s*\(TPM\):\s*Limit\s+(\d{1,9}),\s*Requested\s+(\d{1,9})/is,
  );
  if (oversized && Number(oversized[1]) > 0 && Number(oversized[2]) > Number(oversized[1]))
    return 'The request is longer than the plan’s token limit even after the context was cut. Send a shorter message or remove an attachment.';
  if (quota?.kind !== 'daily_quota') return '';
  const wait = formatRetryDelay(quota.retryAfterMs);
  if (!wait) return 'Check this connection’s daily limit or choose another model.';
  return `The provider's retry delay is ${wait}. Check its daily limit or choose another model.`;
}

function cleanFailureDetails(text: string) {
  let details = modelFailureReason(text).trim();
  details = details
    .replace(/\n*\[Change the model or check its connection in [^\]]+\]\([^)]+\)\.?$/i, '')
    .trim();
  details = details
    .replace(/\s*Your [^.\n]+ connection is also set up: you can switch to it in [^.\n]+\.$/, '')
    .trim();
  details = details.replace(/^I couldn['’]t finish (?:this|“[^”]+”|"[^"]+")\.\s*/i, '').trim();
  const advice = modelFailureAdvice(details);
  if (advice && details.endsWith(advice)) details = details.slice(0, -advice.length).trim();
  return details;
}

export function describeModelFailure(text: string): ModelFailureSummary | undefined {
  if (!text.trim()) return undefined;
  const details = cleanFailureDetails(text);
  const normalized = details.replace(/["']/g, '').replace(/\\n/g, ' ');
  // Named before any limit is read: a local-road failure can carry a 429-shaped or timeout-shaped
  // body, and telling the owner to wait out a provider limit for a model on his own machine sends
  // him to wait for something that will never clear.
  if (details.includes(localModelFailureLead)) {
    return {
      kind: 'local_model',
      title: 'The model on this computer did not answer',
      guidance:
        'Mute runs this model here, so nothing was sent anywhere. Add a key in Models, or connect a server you run yourself, and try again.',
      details: details.replace(localModelFailureLead, '').trim(),
    };
  }
  const quota = modelQuotaFailure(details);
  const oversized = details.match(
    /\brequest too large\b.{0,250}?\btokens per minute\s*\(TPM\):\s*Limit\s+(\d{1,9}),\s*Requested\s+(\d{1,9})/is,
  );
  const isTpm = Boolean(
    oversized && Number(oversized[1]) > 0 && Number(oversized[2]) > Number(oversized[1]),
  );
  const isRateLimit =
    !quota &&
    !isTpm &&
    /\b(?:HTTP\s*429|RESOURCE_EXHAUSTED|rate[_\s-]?limit|too many requests|insufficient_quota|quota\s+(?:exceeded|exhausted)|(?:exceeded|exhausted)\s+(?:your\s+)?(?:current\s+)?quota)\b/i.test(
      normalized,
    );
  if (!quota && !isTpm && !isRateLimit) return undefined;

  const modelMatch = details.match(
    /(?:The model request failed:\s*)?([a-z0-9._-]+\s*\/\s*[a-z0-9._:@/-]+)\s*:/i,
  );
  const model = modelMatch?.[1]?.replace(/\s+/g, ' ').trim();
  const statusMatch = details.match(/\bHTTP\s+429\b/i) ?? details.match(/\bRESOURCE_EXHAUSTED\b/i);
  const status = statusMatch?.[0]?.toUpperCase();

  if (quota?.kind === 'credits_depleted') {
    return {
      kind: 'credits_depleted',
      title: 'Prepayment credits depleted',
      guidance:
        'This account has no prepayment credits. Add credits with the provider or choose another connection.',
      model,
      status,
      details,
    };
  }
  if (quota?.kind === 'zero_quota') {
    return {
      kind: 'zero_quota',
      title: 'No quota for this model',
      guidance:
        'This account has no quota for this model. Check its access with the provider or choose another model.',
      model,
      status,
      details,
    };
  }
  if (quota?.kind === 'daily_quota') {
    const wait = formatRetryDelay(quota.retryAfterMs);
    return {
      kind: 'daily_quota',
      title: 'Daily quota reached',
      guidance: wait
        ? `The provider’s retry delay is ${wait}. Check its daily limit or choose another model.`
        : 'Check this connection’s daily limit or choose another model.',
      model,
      status,
      details,
    };
  }
  if (isTpm) {
    return {
      kind: 'tpm_limit',
      title: 'Tokens-per-minute limit exceeded',
      guidance: 'The request is longer than the plan’s token limit even after the context was cut.',
      model,
      status,
      details,
    };
  }
  return {
    kind: 'rate_limit',
    title: 'Rate limit reached',
    guidance:
      'The provider rejected this request due to rate or quota limits. Wait a moment and try again, or choose another model.',
    model,
    status,
    details,
  };
}

/**
 * A provider refusing this request because of its own allowance: a spent quota
 * (429), a tokens-per-minute ceiling, or a payload the free tier will not take.
 * The next provider in the chain has a different allowance, so this is the
 * chain's cue to move. Waiting and retrying the same model cannot lift it.
 */
export function isQuotaRefusal(text: string) {
  if (!text.trim()) return false;
  const normalized = text.replace(/["']/g, '').replace(/\\n/g, ' ');
  if (/\bHTTP\s*429\b/.test(normalized)) return true;
  if (/\b(?:code|status)\b\W{0,4}(?:429|413)\b/i.test(normalized)) return true;
  if (/\bRESOURCE_EXHAUSTED\b|\bPAYLOAD_TOO_LARGE\b|\binsufficient_quota\b/i.test(normalized))
    return true;
  if (/\brequest too large\b/i.test(normalized)) return true;
  if (/\bprompt too long\b/i.test(normalized)) return true;
  if (/\btokens per minute\b|\b(?:I?TPM)\b/.test(normalized)) return true;
  // A provider writes its own code for this, and some of them carry the word inside a
  // Longer identifier: "rate_limit_error", "ratelimited". A trailing \b cannot match
  // There, because an underscore is a word character, so the code is matched whole.
  return /\b(?:rate[ _-]?limit(?:ed|_error|_exceeded)?|too many requests|quota (?:exceeded|exhausted))\b/i.test(
    normalized,
  );
}

export function modelQuotaFailure(text: string) {
  const normalized = text.replace(/["']/g, '').replace(/\\n/g, ' ');
  if (/\bprepayment credits are depleted\b/i.test(normalized))
    return { kind: 'credits_depleted' as const };
  if (!/\b(?:429|quota|quotaValue|RESOURCE_EXHAUSTED)\b/i.test(normalized)) return;
  const kind = /\b(?:quotaValue|limit):\s*0(?!\d|\.\d)/i.test(normalized)
    ? ('zero_quota' as const)
    : /\b(?:GenerateRequestsPerDay\w*|requests?\s*(?:\/|per\s+)day|daily (?:request )?(?:quota|limit))\b/i.test(
          normalized,
        )
      ? ('daily_quota' as const)
      : undefined;
  if (!kind) return;
  const retry = /\bretryDelay:\s*(\d+(?:\.\d+)?)s\b/i.exec(normalized);
  const delay = retry ? Number(retry[1]) * 1000 : 0;
  return {
    kind,
    retryAfterMs: delay > 0 && delay <= 7 * 86400_000 ? Math.ceil(delay) : undefined,
  };
}

function readFailure(text: string) {
  const start = text.indexOf('{');
  const reasons: string[] = [];
  const read = (value: unknown, depth = 0): void => {
    if (depth > 8) return;
    if (typeof value === 'string') {
      if (!value.trim()) return;
      try {
        read(JSON.parse(value), depth + 1);
      } catch {
        reasons.push(value);
      }
    } else if (Array.isArray(value)) {
      for (const item of value.slice(0, 20)) read(item, depth + 1);
    } else if (value && typeof value === 'object') {
      const data = value as Record<string, unknown>;
      for (const key of [
        'code',
        'type',
        'status',
        'quotaMetric',
        'quotaId',
        'quotaValue',
        'retryDelay',
      ]) {
        const field = data[key];
        if (typeof field !== 'string' && typeof field !== 'number') continue;
        reasons.push(
          key === 'code' && /^[45]\d{2}$/.test(String(field))
            ? `HTTP ${field}`
            : `${key}: ${field}`,
        );
      }
      read(data.message, depth + 1);
      read(data.error, depth + 1);
      read(data.details, depth + 1);
      read(data.violations, depth + 1);
      const metadata = data.metadata as Record<string, unknown> | undefined;
      if (metadata && typeof metadata === 'object') {
        for (const key of [
          'provider_name',
          'error_type',
          'provider_code',
          'limit_source',
          'reason',
          'remedy_hint',
        ])
          if (typeof metadata[key] === 'string') reasons.push(`${key}: ${metadata[key]}`);
        read(metadata.raw, depth + 1);
      }
    }
  };
  let end = start === -1 ? -1 : text.lastIndexOf('}');
  for (let tries = 0; end > start && tries < 50; tries++) {
    try {
      read(JSON.parse(text.slice(start, end + 1)));
      break;
    } catch {
      end = text.lastIndexOf('}', end - 1);
    }
  }
  return { start, end, reasons };
}

/**
 * The refusal a provider sends when a request is over its size limit, and the sentence
 * the owner reads instead.
 *
 * Measured 2026-12-08 on a clean install: a request over the free tier's cap came back as
 * "The model request failed: compatible / openai-fast: 413 ... Prompt too long for the
 * free Classic API: 16,000 characters max ... use long prompts and every model with a
 * Pollinations API key at https://enter.pollinations.ai". That names the connection, the
 * model behind it and a paid upsell, and none of it is something the owner can act on.
 * The repo rule is that no error the owner sees names the model behind it, so the whole
 * sentence is replaced here; the provider's own words stay in the log.
 */
export const REQUEST_TOO_LONG =
  'That request was too long to send, so it was not sent. Shorten the message, or attach the content as a file and ask again.';

const oversizeFailure =
  /\b413\b|PAYLOAD_TOO_LARGE|prompt too long|request (?:is )?too (?:long|large)|maximum context length|context_length_exceeded|string too long/i;

/**
 * A per-minute token quota arrives with a 413 too, but it is a rate limit: the provider is asking
 * for a smaller request this minute, not telling the owner their message is too long. The reason
 * and the code stay, and the quota path answers it.
 */
const rateLimitFailure = /rate_limit_exceeded|tokens per minute|\bTPM\b/i;

/** The plain sentence when this failure is a request the provider refused for its size. */
export function requestTooLong(text: string): string | undefined {
  if (rateLimitFailure.test(text)) return undefined;
  return oversizeFailure.test(text) ? REQUEST_TOO_LONG : undefined;
}

export function modelFailureReason(text: string): string {
  const { start, end, reasons } = readFailure(text);
  if (start === -1 || end <= start) return text;
  const rest = reasons.reduce(
    (value, reason) => value.replace(` (${reason})`, ''),
    text.slice(end + 1),
  );
  const head = reasons.length
    ? `${text.slice(0, start)}${[...new Set(reasons)].join('; ')}`
    : text.slice(0, end + 1);
  return `${head}${modelFailureReason(rest)}`;
}

/** The wait a provider states when it refuses on its own allowance, in milliseconds. */
export function statedRetryWindowMs(text: string) {
  const normalized = text.replace(/["']/g, '');
  for (const pattern of [
    // A header-shaped window: "retry_after=864" and "Retry-After: 120" carry the number with no
    // Unit at all, so a pattern that expects "s" reads the window as none.
    /\bretry[-_ ]?after\s*[:=]\s*(\d+(?:\.\d+)?)\b/i,
    /\bretryDelay:\s*(\d+(?:\.\d+)?)s\b/i,
    /\bretry(?:\s+after)?\s*:?\s*(\d+(?:\.\d+)?)\s*s\b/i,
    /\btry again in\s+(\d+(?:\.\d+)?)\s*s\b/i,
    // The same sentence without a unit, where the number ends it: "please try again in 864".
    /\btry again in\s+(\d+(?:\.\d+)?)\s*(?:[.,;)]|$)/i,
  ]) {
    const found = pattern.exec(normalized);
    if (!found) continue;
    const ms = Number(found[1]) * 1000;
    if (ms > 0 && ms <= 7 * 86400_000) return Math.ceil(ms);
  }
  return undefined;
}

/** The longest a turn waits inside itself for a stated window to open. */
export const maxStatedHoldMs = 90_000;

/**
 * How long to hold a turn before sending again, when the provider said when its allowance
 * frees up. One hold per turn and 90 seconds at most: a refusal with no stated window, a
 * window past the ceiling, or a second hold all fall back to the retry ladder.
 */
export function statedRetryHoldMs(reason: string, attempt: number) {
  if (attempt > 0) return undefined;
  const window = statedRetryWindowMs(reason);
  if (window === undefined || window > maxStatedHoldMs) return undefined;
  return Math.min(window + 1_000, maxStatedHoldMs);
}

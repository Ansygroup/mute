import {
  ProviderBusy,
  notePaceResult,
  paceDelay,
  paceIntervalFor,
  providerWaitLimitMs,
  retryBackoffMs,
  serialHosts,
  serialized,
  turnWouldOverrun,
} from './request-queue.ts';
import { freeTierChain } from './free-tier/providers.ts';
import { providerConfigured } from './free-tier/router.ts';
import { trainsOnPrompts } from '../shared/no-training.ts';

/**
 * Measures what an outgoing model request actually carries, before it is sent.
 *
 * The free tier rejects a request over a fixed character budget, so the size of a
 * request is a product property, not a debugging detail: the same task has to be
 * measured again after every change to the prompt or the tool loadout. `describeRequest`
 * turns one serialized body into the lines that breakdown is read from.
 */
import * as ceiling from '../shared/request-ceiling.ts';
import { STAGE_AT, compactionStage, type Stage } from '../shared/compaction-stages.ts';
import { withoutOldestHistory } from '../shared/request-budget.ts';
import { addTurnUsage } from './turn-usage.ts';
import { markProviderFirstByte, markProviderSent } from './turn-marks.ts';
import { currentTurnId, nextCallIndex } from '../shared/turn-scope.ts';
import { currentPurpose } from '../shared/request-priority.ts';

export type RequestPart = { role: string; characters: number; head: string };

/** The size a request body may not pass without the server log naming it. */
export const REQUEST_SIZE_LIMIT = 15_500;

// The ceiling and the share it is fitted to live in shared, because the provider reads the
// Same two numbers to decide when older turns are summarised instead of dropped.
export { REQUEST_HARD_LIMIT, requestTargetShare };
const { REQUEST_HARD_LIMIT, requestTargetShare } = ceiling;

/** What fitting one request came to: the body to send and the size it started at. */
export type FittedRequest = {
  body: string;
  before: number;
  after: number;
  dropped: number;
  deduped: number;
  trimmed: boolean;
  /** Characters a provider counts: the messages and the tool declarations, without the envelope. */
  providerCharacters: number;
  /** Whether a provider that counts messages and tools will take the fitted body. */
  fits: boolean;
  /** The system message, the newest message and the tools: what no drop can remove. */
  fixedCharacters?: number;
  /** What was left of the target for history, and the target itself. */
  historyBudget?: number;
  target?: number;
  /** Whether the request needed more dropped than a turn may lose, so it is not sent. */
  refused: boolean;
  /** How many messages this request was allowed to drop. */
  allowedDrop: number;
  /** Rows of the earlier conversation left out of the newest message, oldest first. */
  droppedHistory?: number;
  /** The compaction stage this request was held to, from `compaction-stages.ts`. */
  stage?: Stage;
};

/**
 * Counts a request the way a provider that caps "messages and tools" does.
 *
 * Measured 2026-12-09: a free-tier turn trimmed its messages down to the floor and still came back
 * 413 "16,000 characters max ... counting messages and tools", because the tool
 * declarations were never part of the size the trimmer watched.
 */
function providerCharactersOf(parsed: { messages?: unknown; tools?: unknown }): number {
  const messages = Array.isArray(parsed.messages) ? JSON.stringify(parsed.messages).length : 0;
  const tools = Array.isArray(parsed.tools) ? JSON.stringify(parsed.tools).length : 0;
  return messages + tools;
}

/**
 * Drops a tool call that repeats an earlier one with the same result.
 *
 * A turn that asks for the same thing twice gets the same answer twice, and carrying both
 * makes the request grow with nothing new in it. A call and its results leave together.
 */
function dropRepeatedPairs(messages: Array<Record<string, unknown>>): {
  messages: Array<Record<string, unknown>>;
  deduped: number;
} {
  const seen = new Set<string>();
  const kept: Array<Record<string, unknown>> = [];
  let deduped = 0;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message) continue;
    const calls = message.tool_calls as
      Array<{ function?: { name?: string; arguments?: string } }> | undefined;
    if (message.role === 'assistant' && Array.isArray(calls) && calls.length > 0) {
      const results: Array<Record<string, unknown>> = [];
      let at = index + 1;
      while (at < messages.length && messages[at]?.role === 'tool') {
        const result = messages[at];
        if (result) results.push(result);
        at += 1;
      }
      if (results.length > 0) {
        const key = JSON.stringify([
          calls.map((entry) => [entry.function?.name ?? '', entry.function?.arguments ?? '']),
          results.map((result) => result.content ?? ''),
        ]);
        if (seen.has(key)) {
          deduped += 1;
          // The call still happened, so one line says it did. Without a line, a dropped pair
          // Reads as a call that never ran, and the model makes it again.
          const names = calls.map((entry) => entry.function?.name ?? 'a tool').join(', ');
          kept.push({
            role: 'assistant',
            content: `[repeated call: ${names} ran earlier in this turn; its result is kept once above]`,
          });
          index = at - 1;
          continue;
        }
        seen.add(key);
      }
    }
    kept.push(message);
  }
  return { messages: kept, deduped };
}

/**
 * Fits a request inside a provider's character budget before it is sent.
 *
 * The system message and the newest message are never dropped: the first carries the
 * instructions and the second is what the turn is about. Older messages go first, and
 * if the request is still too large the largest remaining message is cut, so a single
 * huge tool result cannot hold the whole request over the budget.
 */
/**
 * The character budget a request is held to before it is sent.
 *
 * A loopback endpoint is our own gateway, not a provider: the gateway applies each provider's
 * own ceiling itself (`requestFit`), and a second cap out here refuses the request before the
 * gateway can route it. Measured 2026-12-09: a 46,810-character turn was refused at 16,000
 * for `127.0.0.1:3000`, which is the gateway's own address.
 */
export function requestLimitFor(url: string): number {
  return isLocalUrl(url) ? Number.POSITIVE_INFINITY : REQUEST_HARD_LIMIT;
}

/** Whether this address is this process, where the body is not a provider's to refuse. */
function isLocalUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return (
      hostname === '127.0.0.1' ||
      hostname === 'localhost' ||
      hostname === '::1' ||
      hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

export function fitRequest(body: string, limit = REQUEST_HARD_LIMIT): FittedRequest {
  const unchanged: FittedRequest = {
    body,
    before: body.length,
    after: body.length,
    dropped: 0,
    deduped: 0,
    trimmed: false,
    providerCharacters: body.length,
    fits: body.length <= limit,
    refused: false,
    allowedDrop: 0,
  };
  let parsed: { messages?: Array<Record<string, unknown>>; tools?: unknown };
  try {
    parsed = JSON.parse(body);
  } catch {
    return unchanged;
  }
  const parsedMessages = parsed.messages;
  if (!Array.isArray(parsedMessages) || parsedMessages.length < 2) return unchanged;
  // The same call with the same result says nothing new the second time.
  // A turn that repeats a call would otherwise carry the same result once per call.
  const { messages, deduped } = dropRepeatedPairs(parsedMessages);
  // The budget is the ceiling minus the fixed part: the system message, the newest message
  // And the tools are never dropped, so the history can only have what is left. The fixed part
  // Is measured as the body it will be sent as, envelope included, because that is what a
  // Provider counts; measuring the pieces separately would leave the envelope uncounted.
  const target = Number.isFinite(limit) ? Math.floor(limit * requestTargetShare) : limit;
  const keepFirst = messages[0];
  const keepLast = messages[messages.length - 1];
  const fixedCharacters = JSON.stringify({
    ...parsed,
    messages: [keepFirst, keepLast],
  }).length;
  const historyBudget = target - fixedCharacters;
  // The earlier conversation can live inside the newest message as a field, and dropping whole
  // Messages cannot shrink that. Measured 2026-12-10: a two-message request carried 19,650
  // Characters of recentConversation in the newest message, so the fixed part alone was over the
  // Ceiling and the turn was refused with nothing dropped. Rows go oldest first, the newest stays.
  if (historyBudget <= 0) {
    let last = keepLast;
    let rows = 0;
    for (;;) {
      const trimmedHistory = withoutOldestHistory([last]);
      if (trimmedHistory.characters <= 0) break;
      last = trimmedHistory.messages[0] as Record<string, unknown>;
      rows += 1;
      const messages = [keepFirst, last];
      const providerCharacters = providerCharactersOf({ ...parsed, messages });
      if (providerCharacters <= target) {
        const trimmedBody = JSON.stringify({ ...parsed, messages });
        return {
          body: trimmedBody,
          before: body.length,
          after: trimmedBody.length,
          dropped: 0,
          deduped,
          trimmed: true,
          providerCharacters,
          fits: true,
          refused: false,
          allowedDrop: 0,
          droppedHistory: rows,
          fixedCharacters,
          historyBudget,
          target,
        };
      }
    }
  }
  if (historyBudget <= 0) {
    // The fixed part left no room under the share the turn is built to, and nothing in the
    // Conversation can be dropped to make room. The share is headroom for what a turn adds
    // After the body is built; it is not the size that refuses a body. A request that fits the
    // Provider's own ceiling is sent instead of being refused for the owner.
    const fixedProviderCharacters = providerCharactersOf(parsed);
    if (fixedProviderCharacters <= limit)
      return {
        ...unchanged,
        providerCharacters: fixedProviderCharacters,
        fits: true,
        fixedCharacters,
        historyBudget,
        target,
      };
    return {
      body,
      before: body.length,
      after: body.length,
      dropped: 0,
      deduped,
      trimmed: false,
      providerCharacters: fixedProviderCharacters,
      fits: false,
      refused: true,
      allowedDrop: 0,
      fixedCharacters,
      historyBudget,
      target,
    };
  }
  if (deduped === 0 && body.length <= target)
    return { ...unchanged, fits: true, fixedCharacters, historyBudget, target };
  if (body.length <= target) {
    const dedupedBody = JSON.stringify({ ...parsed, messages });
    const dedupedCharacters = providerCharactersOf({ ...parsed, messages });
    return {
      body: dedupedBody,
      before: body.length,
      after: dedupedBody.length,
      dropped: 0,
      deduped,
      trimmed: true,
      providerCharacters: dedupedCharacters,
      fits: dedupedBody.length <= target,
      refused: false,
      allowedDrop: 0,
    };
  }
  let middle = messages.slice(1, -1);
  // The fifth-of-the-conversation limit is gone: the history budget above already decided how
  // Much history this request could carry, so what is left of it may go to make the turn fit.
  const allowedDrop = middle.length;
  let dropped = 0;
  let trimmed = false;
  const sizeOf = () =>
    JSON.stringify({ ...parsed, messages: [keepFirst, ...middle, keepLast] }).length;
  // Cut a message bigger than half the budget instead of dropping it.
  // The newest tool result is cut last: a cut answer read as a missing one loops the model.
  const newestResult = [...middle].reverse().find((message) => message.role === 'tool');
  for (let pass = 0; pass < 4 && sizeOf() > target; pass += 1) {
    const marker = '\n[truncated to fit the provider budget]';
    const candidates = [keepLast, ...middle]
      .filter(
        (message) => typeof message.content === 'string' && message.content.length > target / 2,
      )
      .sort((a, b) => {
        const newest = Number(a === newestResult) - Number(b === newestResult);
        if (newest !== 0) return newest;
        return JSON.stringify(b).length - JSON.stringify(a).length;
      });
    if (candidates.length === 0) break;
    let cut = false;
    for (const message of candidates) {
      const content = message.content as string;
      const overflow = sizeOf() - target;
      if (overflow <= 0) break;
      const keep = Math.max(0, content.length - overflow - marker.length - 64);
      if (keep >= content.length) continue;
      message.content = content.slice(0, keep) + marker;
      trimmed = true;
      cut = true;
    }
    if (!cut) break;
  }
  // A call and its result are one unit.
  // Dropping half a pair makes a provider answer "No tool call found for function call output".
  // That ends the turn with nothing to show, so a pair is dropped whole or kept whole.
  const units: Array<Array<Record<string, unknown>>> = [];
  for (const message of middle) {
    const unit = units[units.length - 1];
    const head = unit?.[0];
    if (
      message.role === 'tool' &&
      unit &&
      head?.role === 'assistant' &&
      Array.isArray(head.tool_calls)
    ) {
      unit.push(message);
      continue;
    }
    units.push([message]);
  }
  while (
    units.length > 0 &&
    sizeOf() > target &&
    dropped + (units[0]?.length ?? 0) <= allowedDrop
  ) {
    const [removed] = units.splice(0, 1);
    dropped += removed?.length ?? 0;
    trimmed = true;
    // The size is measured on what is left, so the loop stops as soon as the request fits.
    middle = units.flat();
  }
  // Everything droppable is gone and the fixed part alone is still over the target, so this
  // Turn is not sent: the budget, not a fixed share of the messages, decides what may go.
  if (sizeOf() > target) {
    return {
      body,
      before: body.length,
      after: body.length,
      dropped,
      deduped,
      trimmed,
      providerCharacters: providerCharactersOf({ ...parsed, messages }),
      fits: false,
      refused: true,
      allowedDrop,
      fixedCharacters,
      historyBudget,
      target,
    };
  }
  middle = units.flat();
  const fitted = [keepFirst, ...middle, keepLast];
  // The newest message is never dropped, so a pair can still be split at the end.
  // A tool result whose call is gone is dropped here rather than sent as an orphan.
  const called = new Set<string>();
  for (const message of fitted)
    for (const entry of (message.tool_calls as Array<{ id?: string }> | undefined) ?? [])
      if (entry?.id) called.add(entry.id);
  const paired = fitted.filter(
    (message) =>
      message.role !== 'tool' ||
      typeof message.tool_call_id !== 'string' ||
      called.has(message.tool_call_id),
  );
  const out = JSON.stringify({ ...parsed, messages: paired });
  const providerCharacters = providerCharactersOf({ ...parsed, messages: paired });
  return {
    body: out,
    before: body.length,
    after: out.length,
    dropped,
    deduped,
    trimmed,
    providerCharacters,
    // The fit is measured on the body as it will be sent, which is what a provider counts.
    fits: out.length <= target,
    refused: false,
    allowedDrop,
    fixedCharacters,
    historyBudget,
    target,
  };
}

/**
 * The staged compaction of a request, decided by how full it is of the provider's ceiling.
 *
 * `compaction-stages.ts` declares three thresholds and this is where they act. A large tool result
 * is shortened first, because that loses the least: it keeps every turn of the conversation and
 * only shortens bytes the model can re-read from the workspace. Only when shortening the results
 * cannot bring the request under the stage's own floor does the heavier stage run and the request
 * is fitted. Before this, nothing happened until a request was already over the ceiling, so a
 * request at 99% left with no room for the tool result the turn adds next.
 *
 * The stage decides what may be touched, never the ceiling: the ceiling stays 16,000 characters.
 */
export function compactRequest(body: string, limit = REQUEST_HARD_LIMIT): FittedRequest {
  const stage: Stage = Number.isFinite(limit) ? compactionStage(body.length, limit) : 'none';
  const unchanged: FittedRequest = {
    body,
    before: body.length,
    after: body.length,
    dropped: 0,
    deduped: 0,
    trimmed: false,
    providerCharacters: body.length,
    fits: body.length <= limit,
    refused: false,
    allowedDrop: 0,
    stage,
  };
  if (stage === 'none') return unchanged;
  const floor = Math.floor(limit * STAGE_AT[stage]);
  const shortened = trimToolResults(body, floor, stage);
  const trimmedBody = shortened?.body ?? body;
  // Results alone brought it under this stage's floor, so no turn has to go.
  if (trimmedBody.length <= floor) return shortened ?? unchanged;
  if (stage === 'trim-results') return shortened ?? unchanged;
  const fitted = fitRequest(trimmedBody, limit);
  return {
    ...fitted,
    before: body.length,
    trimmed: fitted.trimmed || shortened !== undefined,
    stage,
  };
}

/** The marker a shortened tool result carries, so the model knows the rest exists. */
const trimmedResultMarker = ' [trimmed: tool result shortened to fit the request budget]';

/**
 * Shortens the largest tool results until the request is back under `floor`.
 *
 * Only tool results are touched: every turn stays, and the newest result is shortened last,
 * because a cut answer read as a missing one loops the model. A result under half the reference
 * size is left alone, since shortening it saves little and costs the same to explain.
 */
function trimToolResults(body: string, floor: number, stage: Stage): FittedRequest | undefined {
  let parsed: { messages?: Array<Record<string, unknown>>; tools?: unknown };
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  const messages = parsed.messages;
  if (!Array.isArray(messages) || messages.length < 2) return undefined;
  const sizeOf = () => JSON.stringify(parsed).length;
  if (sizeOf() <= floor) return undefined;
  const newestResult = [...messages].reverse().find((message) => message?.role === 'tool');
  const candidates = messages
    .filter(
      (message) =>
        message?.role === 'tool' &&
        typeof message.content === 'string' &&
        message.content.length > ceiling.toolResultReferenceCharacters / 2,
    )
    .sort((a, b) => {
      const newest = Number(a === newestResult) - Number(b === newestResult);
      if (newest !== 0) return newest;
      return (b.content as string).length - (a.content as string).length;
    });
  let shortened = 0;
  // The marker is JSON-escaped when the body is measured, so a pass can land a character short.
  // Three passes converge; each one measures the body it is about to send, not an estimate.
  for (let pass = 0; pass < 3 && sizeOf() > floor; pass += 1) {
    for (const message of candidates) {
      const overflow = sizeOf() - floor;
      if (overflow <= 0) break;
      const content = message.content as string;
      const keep = Math.max(0, content.length - overflow - trimmedResultMarker.length);
      if (keep >= content.length) continue;
      message.content = content.slice(0, keep) + trimmedResultMarker;
      shortened += 1;
    }
  }
  if (shortened === 0) return undefined;
  const trimmedBody = JSON.stringify(parsed);
  return {
    body: trimmedBody,
    before: body.length,
    after: trimmedBody.length,
    dropped: 0,
    deduped: 0,
    trimmed: true,
    providerCharacters: providerCharactersOf(parsed),
    fits: trimmedBody.length <= REQUEST_HARD_LIMIT,
    refused: false,
    allowedDrop: 0,
    stage,
  };
}

/** What one provider's requests came to, counted without writing a log line each. */
export type RequestTally = {
  requests: number;
  overLimit: number;
  failed: number;
  rejected: number;
};

/**
 * Per-provider request counts, so "how many requests were rejected for size" is a number to
 * Read rather than a search through logs. Kept in memory: the point is the shape of the last
 * Process lifetime, not history.
 */
export const requestTallies = new Map<string, RequestTally>();

// When each serialized host last answered a request, so the next one waits its turn.
const lastCallAt = new Map<string, number>();
// When the current turn first reached each host, so the wait budget covers the whole turn.
const turnStartedAt = new Map<string, number>();

/**
 * Real 429s per provider, so a rate-limited provider is a number to read instead of a guess.
 * Only a response the provider itself sent counts: Mute's own pace and busy refusals are logged
 * Where they are made, because they are not a provider limit.
 */
export const rateLimitCounts = new Map<string, number>();

function tallyFor(provider: string): RequestTally {
  const found = requestTallies.get(provider);
  if (found) return found;
  const created: RequestTally = { requests: 0, overLimit: 0, failed: 0, rejected: 0 };
  requestTallies.set(provider, created);
  return created;
}

function providerOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// One line per distinct size: a request that keeps growing says so once per new size.
const oversizeLogged = new Set<number>();

/**
 * The tool block one provider request carries: how many tools and how many characters, so the
 * tool loadout can be measured on the wire from a running server instead of by hand.
 */
export function toolBlockSize(body: string): { characters: number; count: number } | undefined {
  let parsed: { tools?: unknown };
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  const tools = Array.isArray(parsed.tools) ? parsed.tools : [];
  if (tools.length === 0) return undefined;
  return { characters: JSON.stringify(tools).length, count: tools.length };
}

export function describeRequest(url: string, body: string): string[] {
  const lines = [
    `[body] ${url} ${body.length} characters training=${trainsOnPrompts(url) ? 'yes' : 'no'}`,
  ];
  let parsed: {
    messages?: Array<{ role?: string; content?: unknown }>;
    tools?: Array<{ function?: { name?: string }; name?: string }>;
  };
  try {
    parsed = JSON.parse(body);
  } catch {
    return lines;
  }
  const tools = Array.isArray(parsed.tools) ? parsed.tools : [];
  const sizes = tools
    .map((tool) => [tool.function?.name ?? tool.name ?? '?', JSON.stringify(tool).length] as const)
    .sort((a, b) => b[1] - a[1]);
  const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
  lines.push(
    `[parts] total=${body.length} messages=${JSON.stringify(messages).length} tools=${JSON.stringify(tools).length} count=${tools.length} msgs=${messages.length}`,
  );
  lines.push(
    `[tools] ${sizes
      .slice(0, 8)
      .map(([name, size]) => `${name}:${size}`)
      .join(' ')}`,
  );
  const parts: RequestPart[] = messages.map((message, index) => {
    const text = JSON.stringify(message);
    return {
      role: `#${index}/${message.role ?? 'unknown'}`,
      characters: text.length,
      head: text.slice(0, 60).replace(/\s+/g, ' '),
    };
  });
  parts.sort((a, b) => b.characters - a.characters);
  lines.push(
    `[msgs] ${parts
      .slice(0, 6)
      .map((part) => `${part.role}:${part.characters}:${part.head}`)
      .join(' | ')}`,
  );
  return lines;
}

export type CallFacts = { model: string; promptChars: number; byRole: string; stream: boolean };

// What the request carries, read off the wire: which model, how many characters, and how those
// Characters split across the roles. The memory brief is not a role of its own: it is already
// Inside the system message by the time the request is built, so it cannot be sized here.
export function callFacts(body: string): CallFacts {
  let parsed: {
    model?: string;
    stream?: boolean;
    messages?: Array<{ role?: string; content?: unknown }>;
  } = {};
  try {
    parsed = JSON.parse(body);
  } catch {
    return { model: '?', promptChars: body.length, byRole: '?', stream: false };
  }
  const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
  const sizes = new Map<string, number>();
  for (const message of messages) {
    const role = message.role ?? 'unknown';
    sizes.set(role, (sizes.get(role) ?? 0) + JSON.stringify(message).length);
  }
  const byRole = [...sizes.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([role, size]) => `${role}:${size}`)
    .join(',');
  return {
    model: parsed.model ?? '?',
    promptChars: body.length,
    byRole: byRole || 'none',
    stream: parsed.stream === true,
  };
}

export type CallTiming = {
  firstDelta?: number;
  total: number;
  outTokens?: number;
  outChars: number;
  /** The provider's HTTP status; absent means the call came back ok. */
  status?: number;
  /** Prompt tokens the provider billed, and how many of them it served from its cache. */
  inTokens?: number;
  cacheRead?: number;
  cacheWrite?: number;
};

// One line per model call. The gap between the first token and the total is what separates a model
// That generates slowly from a request that waited: a small first token and a long total is
// Throughput, a long first token is waiting.
export function callLine(host: string, facts: CallFacts, timing: CallTiming, idx?: number): string {
  const turn = currentTurnId() ?? '-';
  const first = timing.firstDelta === undefined ? 'none' : `${timing.firstDelta}ms`;
  const tokens = timing.outTokens === undefined ? 'none' : String(timing.outTokens);
  const status = timing.status === undefined ? 'ok' : String(timing.status);
  // The time the call ended, so a reader can line a refusal up with the turn that paid for it.
  // Without it a leg-wide count cannot tell "this turn was refused" from "something was, somewhere".
  const at = new Date().toISOString();
  // The cache numbers ride on the same line as the timing: a request whose prompt was served from
  // the provider's cache costs a fraction of one that missed, and until these were printed nobody
  // Could tell the two apart afterwards. `none` is the provider saying nothing, which is not zero.
  const count = (value: number | undefined) => (value === undefined ? 'none' : String(value));
  return `[call] ${host} turn=${turn} idx=${idx ?? '-'} model=${facts.model} stream=${facts.stream ? 'yes' : 'no'} prompt_chars=${facts.promptChars} first_delta=${first} total=${timing.total}ms out_tokens=${tokens} in_tokens=${count(timing.inTokens)} cache_read=${count(timing.cacheRead)} cache_write=${count(timing.cacheWrite)} out_chars=${timing.outChars} at=${at} status=${status} msgs=[${facts.byRole}]`;
}

// Reads a copy of the response to time the first token and count what came back, without taking
// Anything from the caller's own stream. A body that is not a stream of events reads as one chunk,
// So its first token time equals its total.
export async function watchCall(
  response: Response,
  facts: CallFacts,
  host: string,
  startedAt: number,
  idx: number | undefined,
  log: (line: string) => void,
): Promise<void> {
  let copy: Response;
  try {
    copy = response.clone();
  } catch {
    return;
  }
  const reader = copy.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let firstDelta: number | undefined;
  let outChars = 0;
  let outTokens: number | undefined;
  let inTokens: number | undefined;
  let cacheRead: number | undefined;
  let cacheWrite: number | undefined;
  let bytes = 0;
  let raw = '';
  const tools = new Set<string>();
  let pending = '';
  const readContent = (chunk: string) => {
    pending += chunk;
    const lines = pending.split('\n');
    // The last piece may be half an event, so it waits for the next read instead of being dropped.
    pending = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      // The free tier streams bare JSON objects as often as it prefixes them with `data:`, and a
      // Parser that only accepted the prefix counted nothing: every answer logged out_chars=0 and
      // The first-token guard never saw a token.
      const payload = trimmed.startsWith('data:')
        ? trimmed.slice(5).trim()
        : trimmed.startsWith('{')
          ? trimmed
          : '';
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{
            delta?: { content?: string; tool_calls?: Array<{ function?: { name?: string } }> };
            message?: { content?: string; tool_calls?: Array<{ function?: { name?: string } }> };
          }>;
          usage?: {
            completion_tokens?: number;
            prompt_tokens?: number;
            prompt_tokens_details?: { cached_tokens?: number };
            input_tokens?: number;
            cache_read_input_tokens?: number;
            cache_creation_input_tokens?: number;
          };
          message?: {
            usage?: {
              input_tokens?: number;
              prompt_tokens?: number;
              prompt_tokens_details?: { cached_tokens?: number };
              cache_read_input_tokens?: number;
              cache_creation_input_tokens?: number;
            };
          };
          candidates?: Array<{
            content?: {
              parts?: Array<{ text?: string; thought?: boolean; functionCall?: { name?: string } }>;
            };
          }>;
          usageMetadata?: {
            candidatesTokenCount?: number;
            promptTokenCount?: number;
            cachedContentTokenCount?: number;
          };
        };
        for (const choice of parsed.choices ?? []) {
          outChars += (choice.delta?.content ?? choice.message?.content ?? '').length;
          for (const call of [
            ...(choice.delta?.tool_calls ?? []),
            ...(choice.message?.tool_calls ?? []),
          ])
            if (call.function?.name) tools.add(call.function.name);
        }
        // Google answers in its own shape on its native endpoint, and a reader that knew only the
        // OpenAI one counted every Gemini answer as zero characters: a live turn logged out_chars=0
        // On five calls that had answered, and the log read as a provider returning nothing. A
        // Thought part is not answer text, so it is not counted as one.
        for (const candidate of parsed.candidates ?? [])
          for (const part of candidate.content?.parts ?? []) {
            if (!part.thought) outChars += (part.text ?? '').length;
            if (part.functionCall?.name) tools.add(part.functionCall.name);
          }
        if (parsed.usage?.completion_tokens !== undefined)
          outTokens = parsed.usage.completion_tokens;
        if (parsed.usageMetadata?.candidatesTokenCount !== undefined)
          outTokens = parsed.usageMetadata.candidatesTokenCount;
        // The cache is reported in three shapes and none of them is the others: OpenAI-compatible
        // hosts put the prompt count in `prompt_tokens` and the hit in `prompt_tokens_details`,
        // Anthropic puts them in the message's usage as `input_tokens` beside `cache_read_input_tokens`
        // and `cache_creation_input_tokens`, and Google puts them in `usageMetadata`. A reader that
        // knew one shape reported `none` for the other two, which reads as "this host does not cache".
        const usage = parsed.usage ?? parsed.message?.usage;
        if (usage?.prompt_tokens !== undefined) inTokens = usage.prompt_tokens;
        if (usage?.input_tokens !== undefined) inTokens = usage.input_tokens;
        if (usage?.prompt_tokens_details?.cached_tokens !== undefined)
          cacheRead = usage.prompt_tokens_details.cached_tokens;
        if (usage?.cache_read_input_tokens !== undefined) cacheRead = usage.cache_read_input_tokens;
        if (usage?.cache_creation_input_tokens !== undefined)
          cacheWrite = usage.cache_creation_input_tokens;
        if (parsed.usageMetadata?.promptTokenCount !== undefined)
          inTokens = parsed.usageMetadata.promptTokenCount;
        if (parsed.usageMetadata?.cachedContentTokenCount !== undefined)
          cacheRead = parsed.usageMetadata.cachedContentTokenCount;
      } catch {
        // A line that is not one whole event is counted by the next read of the same event.
      }
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    firstDelta ??= Date.now() - startedAt;
    const text = decoder.decode(value, { stream: true });
    bytes += value.byteLength;
    if (raw.length < 400) raw += text.slice(0, 400 - raw.length);
    readContent(text);
  }
  // A whole answer that arrives as one JSON body has no newline in it, so it sat in the pending
  // Piece and was never counted: every non-streamed reply logged out_chars=0, which read as a
  // Provider answering with nothing when it had answered in full.
  if (pending.trim()) readContent('\n');
  log(
    callLine(
      host,
      facts,
      {
        firstDelta,
        total: Date.now() - startedAt,
        outTokens,
        outChars,
        inTokens,
        cacheRead,
        cacheWrite,
      },
      idx,
    ),
  );
  if (response.ok && outChars === 0)
    log(
      `[empty] host=${host} status=${response.status} type=${response.headers.get('content-type') ?? '-'} bytes=${bytes} tools=${[...tools].join(',') || 'none'} head=${JSON.stringify(raw.slice(0, 300))}`,
    );
}

/**
 * Measures every outgoing request and logs only what needs a person: a body over the budget
 * Once per new size, and any request that came back not ok. The breakdown itself stays behind
 * `enabled`, because it is for reading a single request, not for a running server.
 */
/** The longest a streamed answer may stay silent before its first event counts as no answer. */
export const firstTokenLimitMs = 8_000;

/** How many times a silent call is repeated before the host is left for another provider. */
export const firstTokenRetries = 1;

// Whether this request asked for a streamed answer. The response header is not the test: a provider
// That streams server-sent events under `text/plain` is still a stream, and reading the header alone
// Left the guard asleep on the one host it was written for.
const wantsStream = (body: unknown): boolean =>
  typeof body === 'string' && /"stream"\s*:\s*true/.test(body);

// Holds a streamed response until its first event arrives, so a provider that took the request and
// Then went quiet is caught here instead of leaving the screen empty for the whole wait. The first
// Chunk is put back in front of the stream the caller reads, so nothing is lost.
async function firstEventWithin(
  response: Response,
  limitMs: number,
): Promise<Response | undefined> {
  const reader = response.body?.getReader();
  if (!reader) return response;
  const decoder = new TextDecoder();
  const heads: Uint8Array[] = [];
  let seen = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent: { silent: true } = { silent: true };
  const limit = new Promise<{ silent: true }>((resolve) => {
    timer = setTimeout(() => resolve(silent), limitMs);
  });
  let ended = false;
  for (;;) {
    const next = await Promise.race([reader.read(), limit]);
    if (next === silent) {
      if (timer) clearTimeout(timer);
      await reader.cancel().catch(() => {});
      return undefined;
    }
    const chunk = next as ReadableStreamReadResult<Uint8Array>;
    if (chunk.done) {
      ended = true;
      break;
    }
    heads.push(chunk.value);
    seen += decoder.decode(chunk.value, { stream: true });
    // The first event with text is what counts. The provider opens with a chunk that carries only
    // `"delta":{"role":"assistant"}`, so waiting for any chunk, or for any `data:` line, passes in
    // Milliseconds and leaves the real wait untouched. A body that is not server-sent events is
    // Accepted as soon as it carries anything that is not whitespace.
    if (/"(?:content|text)":"[^"]/.test(seen)) break;
    if (!/^\s*:/.test(seen) && !seen.includes('data:') && seen.trim().length > 0) break;
  }
  if (timer) clearTimeout(timer);
  const replay = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const head of heads) controller.enqueue(head);
      if (ended) controller.close();
    },
    async pull(controller) {
      if (ended) {
        controller.close();
        return;
      }
      const next = await reader.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return new Response(replay, { status: response.status, headers: response.headers });
}

/** True for the one-token cache-warm request the provider SDK sends beside a turn. */
function isCacheWarm(body: unknown): boolean {
  if (typeof body !== 'string') return false;
  try {
    const parsed = JSON.parse(body) as {
      max_completion_tokens?: unknown;
      max_tokens?: unknown;
      messages?: unknown;
    };
    if (!Array.isArray(parsed.messages)) return false;
    return parsed.max_completion_tokens === 1 || parsed.max_tokens === 1;
  } catch {
    return false;
  }
}

export function instrumentFetch(
  enabled: boolean,
  log: (line: string) => void = (line) => console.log(line),
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  firstTokenMs: number = firstTokenLimitMs,
): () => void {
  const original = globalThis.fetch;
  const handle = async (input: unknown, init?: { body?: unknown; signal?: AbortSignal }) => {
    const url = String(input);
    const body = init?.body;
    const provider = providerOf(url);
    const callStarted = Date.now();
    const callIdx = nextCallIndex();
    const facts = typeof body === 'string' ? callFacts(body) : undefined;
    const tally = tallyFor(provider);
    tally.requests += 1;
    const size = typeof body === 'string' ? body.length : 0;
    if (typeof body === 'string') {
      const block = toolBlockSize(body);
      if (block) log(`[toolblock] ${provider} characters=${block.characters} count=${block.count}`);
    }
    if (typeof body === 'string' && size > REQUEST_SIZE_LIMIT) {
      tally.overLimit += 1;
      if (!oversizeLogged.has(size)) {
        oversizeLogged.add(size);
        for (const line of describeRequest(url, body)) log(line);
      }
    }
    if (enabled && typeof body === 'string')
      for (const line of describeRequest(url, body)) log(line);
    let send = init;
    const limit = requestLimitFor(url);
    // The provider SDK warms a prompt cache with a one-token request of the same conversation
    // (pi-ai/cache-warming.js sets maxTokens 1, no continuation, no retries). It is not the
    // Turn: it is never trimmed, never refused for size, and never counts against the request
    // Budget the owner's answer is measured by.
    if (isCacheWarm(body)) return original(input as RequestInfo, init as RequestInit);
    // The answer's first request is the one the owner waits on, so it carries the turn's two
    // Provider marks. Internal work is behind it in the same turn and must not claim them.
    const answerTurn =
      currentPurpose() === 'answer' && !isLocalUrl(url) ? currentTurnId() : undefined;
    if (answerTurn) markProviderSent(answerTurn);
    // Every request is held to the compaction stage its size falls in, not only the ones already
    // Over the ceiling: a request at 99% leaves no room for the tool result the turn adds next.
    const fitted = typeof body === 'string' ? compactRequest(body, limit) : undefined;
    if (fitted?.trimmed) {
      log(
        `[trim] ${provider} stage=${fitted.stage ?? 'none'} before=${fitted.before} after=${fitted.after} dropped=${fitted.dropped} historyRows=${fitted.droppedHistory ?? 0} providerChars=${fitted.providerCharacters} limit=${limit} fits=${fitted.fits ? 'yes' : 'no'}`,
      );
      send = { ...init, body: fitted.body };
    }
    if (fitted?.refused) {
      tally.failed += 1;
      tally.rejected += 1;
      // The numbers stay in the log: the owner reads a sentence about their message, not about
      // The system prompt and the tool declarations, which are ours and not theirs to shorten.
      log(
        `[trim] ${provider} refused dropped=${fitted.dropped} allowed=${fitted.allowedDrop} fixed=${fitted.fixedCharacters ?? 0} providerChars=${fitted.providerCharacters} limit=${limit} target=${fitted.target ?? limit}`,
      );
      const message =
        fitted.historyBudget !== undefined && fitted.historyBudget <= 0
          ? 'This message is too long for the current model. Shorten it, or start a new conversation.'
          : 'This conversation is too long for the current model. Start a new conversation to continue.';
      return new Response(JSON.stringify({ error: { message, code: 'turn_too_large' } }), {
        status: 413,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (fitted && !fitted.fits) {
      tally.failed += 1;
      tally.rejected += 1;
      log(
        `[trim] ${provider} refused providerChars=${fitted.providerCharacters} limit=${limit} dropped=${fitted.dropped}`,
      );
      const message = `The request is ${fitted.providerCharacters} characters counted over messages and tools, and the provider takes ${limit}. Dropping ${fitted.dropped} earlier message${fitted.dropped === 1 ? '' : 's'} did not bring it under, so the turn stops here instead of failing at the provider.`;
      return new Response(JSON.stringify({ error: { message, code: 'request_too_large' } }), {
        status: 413,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (serialHosts.has(provider)) {
      const now = Date.now();
      // A host that answers one request at a time only needs its own interval kept when no
      // Other provider can take the call; otherwise a short gap is enough and the router
      // Moves on when the host refuses.
      // A keyless provider is not an alternative worth dropping the wait for: the two in the
      // Chain are the anonymous tier that answers one request at a time and a local model that
      // May not be running. Only a provider with a key configured can take the call instead.
      const hasAlternative = freeTierChain.some(
        (entry) => entry.name !== provider && entry.keyEnv && providerConfigured(entry),
      );
      const interval = paceIntervalFor(provider, hasAlternative);
      const startedAt = turnStartedAt.get(provider) ?? now;
      if (now - startedAt > providerWaitLimitMs) {
        turnStartedAt.set(provider, now);
      }
      const turnStart = turnStartedAt.get(provider) ?? now;
      const wait = paceDelay(lastCallAt.get(provider) ?? 0, now, interval);
      if (wait > 0 && turnWouldOverrun(turnStart, now, wait)) {
        tally.failed += 1;
        tally.rejected += 1;
        log(
          `[pace] ${provider} refused waited=${wait}ms turn=${now - turnStart}ms budget=${providerWaitLimitMs}ms`,
        );
        const seconds = Math.round(providerWaitLimitMs / 1000);
        const message = `The provider answers one request every 45 seconds, and this turn has already used its ${seconds} seconds. Start a new turn to continue.`;
        return new Response(JSON.stringify({ error: { message, code: 'provider_pace' } }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (wait > 0) {
        log(`[pace] ${provider} waited=${wait}ms`);
        await sleep(wait);
      }
      lastCallAt.set(provider, Date.now());
    }
    const response = await original(input as never, send as never);
    if (answerTurn) markProviderFirstByte(answerTurn);
    // A refused call is still a call that happened, and its status is the only thing that says
    // Whether the provider or Mute is the reason: a 429 here is quota, not a broken turn.
    if (facts && !response.ok)
      log(
        callLine(
          provider,
          facts,
          { total: Date.now() - callStarted, outChars: 0, status: response.status },
          callIdx,
        ),
      );
    if (facts && response.ok)
      void watchCall(response, facts, provider, callStarted, callIdx, log).catch(() => {});
    // The host's own answer sets the next gap: a refusal doubles it, a success puts it back.
    notePaceResult(provider, response.ok ? 'ok' : response.status);
    if (response.ok) {
      // A successful answer carries the token counts the provider billed.
      // Recorded so a request's size can be read in tokens, not only in characters.
      const clone = (response as Response).clone;
      if (typeof clone !== 'function') return response;
      void response
        .clone()
        .json()
        .then((parsed: { usage?: { prompt_tokens?: number; completion_tokens?: number } }) => {
          const usage = parsed?.usage;
          // The turn this request belongs to adds it up, so a turn's spend is a stored number and
          // Not only a line in this log.
          addTurnUsage(usage);
          if (usage?.prompt_tokens === undefined && usage?.completion_tokens === undefined) return;
          log(
            `[usage] ${provider} prompt=${usage.prompt_tokens ?? 0} completion=${usage.completion_tokens ?? 0}`,
          );
        })
        .catch(() => {});
    }
    if (!response.ok) {
      tally.failed += 1;
      if (response.status === 413) tally.rejected += 1;
      if (response.status === 429) {
        const count = (rateLimitCounts.get(provider) ?? 0) + 1;
        rateLimitCounts.set(provider, count);
        log(`[provider] ${provider} 429 n=${count}`);
        // The limit the provider applied and what it says is left, so a 429 is a number.
        const header = (name: string) =>
          typeof response.headers?.get === 'function' ? (response.headers.get(name) ?? '-') : '-';
        log(
          `[limit] ${provider} tokens=${header('x-ratelimit-limit-tokens')} remaining=${header('x-ratelimit-remaining-tokens')} retry_after=${header('retry-after')}`,
        );
      }
      log(`[request] ${provider} failed ${response.status} at ${size} characters`);
    }
    return response;
  };
  globalThis.fetch = ((input: unknown, init?: { body?: unknown; signal?: AbortSignal }) => {
    const host = providerOf(String(input));
    if (!serialHosts.has(host)) return handle(input, init);
    const started = Date.now();
    const bounded = init?.signal
      ? init
      : { ...init, signal: AbortSignal.timeout(providerWaitLimitMs) };
    const streamed = wantsStream(init?.body);
    // A provider that answers 503 is cooling or briefly away, which is the same wait as a rate
    // Limit and clears the same way. One short retry keeps that off the person's screen.
    const retryStatuses = new Set([429, 503]);
    const attempt = async () => {
      let silent = 0;
      let guarded = true;
      for (let tries = 0; ; tries += 1) {
        let response = await handle(input, bounded);
        if (guarded && !retryStatuses.has(response.status) && streamed) {
          const first = await firstEventWithin(response, firstTokenMs);
          if (!first) {
            silent += 1;
            log(
              `[first-token] ${host} silent=${firstTokenMs}ms attempt=${silent} of ${firstTokenRetries + 1}`,
            );
            if (silent > firstTokenRetries) {
              // The guard has had its attempts. A provider that answers slowly is still a provider
              // That answers, so the last call runs unguarded rather than turning the turn into a
              // Failure the person has to read.
              guarded = false;
              log(`[first-token] ${host} still silent, one more call without the guard`);
            }
            continue;
          }
          response = first;
        }
        if (!retryStatuses.has(response.status) || tries >= retryBackoffMs.length) return response;
        const wait = retryBackoffMs[tries]!;
        log(`[retry] ${host} attempt=${tries + 1} waited=${wait}ms`);
        await sleep(wait);
      }
    };
    // The queue and the call are logged apart: the number this used to print was the whole span
    // From the first attempt to the response, so a slow call and a blocked slot read the same.
    let callStarted = 0;
    return serialized(host, () => {
      callStarted = Date.now();
      return attempt();
    })
      .then((response) => {
        const total = Date.now() - started;
        const waited = callStarted ? callStarted - started : 0;
        const call = callStarted ? Date.now() - callStarted : total;
        if (total > 50) log(`[queue] ${host} wait=${waited}ms call=${call}ms`);
        return response;
      })
      .catch((error: unknown) => {
        if (!(error instanceof ProviderBusy)) throw error;
        log(`[busy] ${host} waited=${error.waitedMs}ms, abandoned for another provider`);
        return new Response(
          JSON.stringify({ error: { message: error.message, code: 'provider_busy' } }),
          {
            status: 429,
            headers: { 'content-type': 'application/json', 'x-provider-busy': '1' },
          },
        );
      });
  }) as typeof globalThis.fetch;
  return () => {
    globalThis.fetch = original;
  };
}

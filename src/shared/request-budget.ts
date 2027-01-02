/**
 * The character budget one request has to fit before it leaves the process.
 *
 * The free tier refuses a request over a fixed size: measured 2026-12-08, the
 * Pollinations Classic API answers "413 PAYLOAD_TOO_LARGE ... 16,000 Characters max
 * (about 4,000 tokens), counting messages and tools" - that token figure is the vendor's
 * Latin-prose ratio and is not what Arabic costs: measured 2026-12-30, 16,000 characters of
 * Arabic prose is about 4,700 tokens on the shipped free-tier tokeniser and about 14,500 on
 * the weakest tokeniser in the catalog. The ceiling below is characters, which is what was
 * measured, and stays as it is. A connection that points at the
 * gateway is trimmed by the gateway before it forwards anything. A connection pointing
 * straight at a provider has nothing in front of it, so the same cap has to live in the
 * request path: measured on a clean install, the third turn of a thread reached 16,272
 * characters, the provider refused it, Mute retried three times over 96 seconds and the
 * turn failed.
 *
 * The budget is applied to the body as it is about to be sent, so it counts what the
 * provider counts: messages and tool declarations together, after every other trim has
 * already run. A trim is recorded, never silent.
 */

/** The measured size at which the free tier refuses a request. */
export const MEASURED_REQUEST_CHARACTERS = 16_000;

/**
 * What the owner reads when even the newest message plus the fixed parts is over the
 * ceiling. A body that is over the cap is a guaranteed refusal, so it is never sent: the
 * turn stops here with a sentence that names no connection and no model.
 */
export const REQUEST_OVER_BUDGET =
  'That request was too long to send, so it was not sent. Shorten the message, or attach the content as a file and ask again.';

/**
 * Hosts whose request size is known, and the size they refuse. Only measured entries are
 * listed: a host without one is left alone rather than given an invented ceiling.
 */
const characterCeilings: ReadonlyArray<{ host: string; characters: number }> = [
  { host: 'pollinations.ai', characters: MEASURED_REQUEST_CHARACTERS },
];

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** The character ceiling a request to this URL has to fit, when one is known. */
export function requestCharacterCeiling(url: string): number | undefined {
  const host = hostOf(url);
  if (!host) return undefined;
  return characterCeilings.find((entry) => host === entry.host || host.endsWith(`.${entry.host}`))
    ?.characters;
}

/**
 * The tools a trim never drops.
 *
 * Tool search is the way back: a tool dropped here can be loaded again by calling it, so
 * it is the one declaration that has to survive a trim. Everything else in the list was
 * loaded by tool search in the first place and can be dropped and reloaded the same way.
 */
export const ALWAYS_KEPT_TOOLS = ['mute_tool_search'];

/**
 * The field a request carries its saved-memory block in. The block is rebuilt from the same
 * store on the next turn, so it is the first thing a trim drops: a later turn reads it again,
 * while a dropped message is conversation this turn no longer carries.
 */
export const SAVED_MEMORY_FIELD = '"memoryForThisRequest":';

/** The span of the saved-memory field inside one message's content, or undefined when it has none. */
function savedMemorySpan(content: string): [number, number] | undefined {
  const key = content.indexOf(SAVED_MEMORY_FIELD);
  if (key < 0) return undefined;
  let index = key + SAVED_MEMORY_FIELD.length;
  if (content[index] !== '"') return undefined;
  index += 1;
  while (index < content.length) {
    const character = content[index];
    if (character === '\\') {
      index += 2;
      continue;
    }
    if (character === '"') break;
    index += 1;
  }
  if (index >= content.length) return undefined;
  const end = index + 1;
  // The comma that joined the field to its neighbour goes with it, so the object stays valid.
  if (content[end] === ',') return [key, end + 1];
  if (content[key - 1] === ',') return [key - 1, end];
  return [key, end];
}

/**
 * The messages without their saved-memory block, and the characters that took out.
 *
 * Only the block goes: every other field of the request data message stays byte for byte, so
 * the turn keeps the instruction it is answered under.
 */
export function withoutSavedMemory<T extends { content?: unknown }>(
  messages: T[],
): { messages: T[]; characters: number } {
  let characters = 0;
  const stripped = messages.map((message) => {
    if (typeof message.content !== 'string') return message;
    const span = savedMemorySpan(message.content);
    if (!span) return message;
    characters += span[1] - span[0];
    return {
      ...message,
      content: message.content.slice(0, span[0]) + message.content.slice(span[1]),
    };
  });
  return { messages: stripped, characters };
}

/**
 * The clock line each turn's instruction opens with.
 *
 * Every turn adds one and the history keeps every one of them, so a conversation carried over
 * ten turns spends ten lines saying what time it was. Only the newest one can be true, so the
 * older ones go before anything else is dropped.
 */
export const CLOCK_LINE = /^Current (?:UTC|local) time:.*$/gm;

export function withoutEarlierTimes<T extends { content?: unknown }>(
  messages: T[],
): { messages: T[]; characters: number } {
  let newest = -1;
  messages.forEach((message, index) => {
    if (typeof message.content !== 'string') return;
    if (CLOCK_LINE.test(message.content)) newest = index;
    CLOCK_LINE.lastIndex = 0;
  });
  let characters = 0;
  const stripped = messages.map((message, index) => {
    if (index === newest || typeof message.content !== 'string') return message;
    const text = message.content;
    CLOCK_LINE.lastIndex = 0;
    if (!CLOCK_LINE.test(text)) return message;
    CLOCK_LINE.lastIndex = 0;
    const without = text
      .replace(CLOCK_LINE, '')
      .replace(/^\n/, '')
      .replace(/\n{2,}/g, '\n');
    characters += text.length - without.length;
    return { ...message, content: without };
  });
  return { messages: stripped, characters };
}

/** The field a request carries the earlier conversation it was given in. */
export const HISTORY_FIELD = '"recentConversation":[';

/** Where each element of the array that follows `HISTORY_FIELD` starts and ends, oldest first. */
function historyElementSpans(content: string): Array<[number, number]> | undefined {
  const key = content.indexOf(HISTORY_FIELD);
  if (key < 0) return undefined;
  let index = key + HISTORY_FIELD.length;
  const spans: Array<[number, number]> = [];
  while (index < content.length) {
    while (index < content.length && /\s/.test(content[index])) index += 1;
    if (content[index] === ']') return spans;
    const start = index;
    let depth = 0;
    while (index < content.length) {
      const character = content[index];
      if (character === '"') {
        index += 1;
        while (index < content.length) {
          if (content[index] === '\\') {
            index += 2;
            continue;
          }
          if (content[index] === '"') break;
          index += 1;
        }
        index += 1;
        if (depth === 0) break;
        continue;
      }
      if (character === '{' || character === '[') depth += 1;
      else if (character === '}' || character === ']') {
        if (depth === 0) break;
        depth -= 1;
        if (depth === 0) {
          index += 1;
          break;
        }
      } else if (character === ',' && depth === 0) break;
      index += 1;
    }
    spans.push([start, index]);
    while (index < content.length && /\s/.test(content[index])) index += 1;
    if (content[index] === ',') {
      index += 1;
      continue;
    }
    return spans;
  }
  return spans;
}

/**
 * The messages with the oldest row of the earlier conversation taken out, and the characters
 * that took out. History is the second thing a trim drops, after the saved-memory block: the
 * rows are context the turn can ask for again with history_search, while a tool is what the
 * turn can do and the newest message is what it was asked.
 */
export function withoutOldestHistory<T extends { content?: unknown }>(
  messages: T[],
): { messages: T[]; characters: number } {
  for (const message of messages) {
    const content = message.content;
    if (typeof content !== 'string') continue;
    const spans = historyElementSpans(content);
    if (!spans || spans.length === 0) continue;
    const [start, end] = spans[0];
    const stop = content[end] === ',' ? end + 1 : end;
    const trimmed = `${content.slice(0, start)}${content.slice(stop)}`;
    return {
      messages: messages.map((item) => (item === message ? { ...item, content: trimmed } : item)),
      characters: stop - start,
    };
  }
  return { messages, characters: 0 };
}

/** What one trim did, so the caller can record it instead of trimming in silence. */
export interface FittedRequest {
  body: string;
  cap: number;
  before: number;
  after: number;
  dropped: number;
  /** Tools dropped to make room, largest first, never tool search itself. */
  droppedTools: string[];
  /** Characters the saved-memory block took out of the body, zero when it stayed. */
  droppedMemory: number;
  /** Rows of the earlier conversation the trim left out, oldest first. */
  droppedHistory: number;
  /** True when even the newest message plus the fixed parts is over the ceiling. */
  overCap: boolean;
}

/**
 * Trims a chat-completions body until it fits the ceiling, oldest message first.
 *
 * The leading system messages and the newest message always stay: the first carries the
 * instructions the turn is answered under and the last carries the request being
 * answered, so a request without them is worse than a request over the budget. Tool
 * declarations are left alone, because dropping a tool changes what the turn can do
 * rather than how much of the conversation it carries. Returns undefined when the body
 * already fits, when it is not a chat request, or when there is nothing it may drop.
 */
export function fitRequestBody(body: string, cap: number): FittedRequest | undefined {
  if (body.length <= cap) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const request = parsed as { messages?: unknown };
  if (!Array.isArray(request.messages) || request.messages.length === 0) return undefined;
  const messages = request.messages as Array<{ role?: string }>;
  const declared = Array.isArray((parsed as { tools?: unknown }).tools)
    ? ((parsed as { tools: unknown[] }).tools as Array<{
        function?: { name?: string };
        name?: string;
      }>)
    : [];
  const toolName = (tool: { function?: { name?: string }; name?: string }) =>
    tool.function?.name ?? tool.name ?? '';
  let tools = declared;
  const size = (list: unknown[]) =>
    JSON.stringify({ ...(parsed as object), messages: list, ...(declared.length ? { tools } : {}) })
      .length;

  const leading: unknown[] = [];
  let start = 0;
  while (start < messages.length && messages[start]?.role === 'system') {
    leading.push(messages[start]);
    start += 1;
  }
  // Loaded tools go before any message does. The fixed parts are the floor: measured on
  // The free tier, the system prompt plus the declared tools already came to 20,053
  // Characters against a 16,000 cap, so dropping messages alone could never fit.
  const droppedTools: string[] = [];
  // A repeated clock line is noise before it is size: only the newest one can be true.
  const detimed = withoutEarlierTimes(messages as Array<{ role?: string; content?: unknown }>);
  let carried = detimed.messages;
  let next = size([...leading, ...carried.slice(start)]);
  // The saved-memory block is rebuilt from the same store on the next turn, so it goes first.
  // Nothing it carries is lost that a later turn cannot read again.
  let droppedMemory = 0;
  if (next > cap) {
    const stripped = withoutSavedMemory(carried);
    const withoutBlock = size([...leading, ...stripped.messages.slice(start)]);
    if (stripped.characters > 0 && withoutBlock < next) {
      droppedMemory = next - withoutBlock;
      carried = stripped.messages;
      next = withoutBlock;
    }
  }
  // History goes next: the rows are context the turn can ask for again.
  // They live inside the request data message, where dropping a message drops the request.
  let droppedHistory = 0;
  while (next > cap) {
    const fewer = withoutOldestHistory(carried);
    if (fewer.characters <= 0) break;
    carried = fewer.messages;
    droppedHistory += 1;
    next = size([...leading, ...carried.slice(start)]);
  }
  if (next > cap && declared.length) {
    const optional = declared
      .map((tool, index) => ({ tool, index }))
      .filter(({ tool }) => !ALWAYS_KEPT_TOOLS.includes(toolName(tool)))
      .sort((a, b) => JSON.stringify(b.tool).length - JSON.stringify(a.tool).length);
    for (const { tool } of optional) {
      if (next <= cap) break;
      droppedTools.push(toolName(tool));
      tools = tools.filter((item) => item !== tool);
      next = size([...leading, ...carried.slice(start)]);
    }
  }

  // The newest message is the request being answered and never goes.
  const kept = carried.slice(start);
  let dropped = 0;
  while (next > cap && kept.length > 1) {
    kept.shift();
    dropped += 1;
    next = size([...leading, ...kept]);
  }
  if (dropped === 0 && droppedTools.length === 0 && droppedMemory === 0 && droppedHistory === 0) {
    // Nothing could be dropped and the body is over the cap, so saying so is the point.
    // A caller that reads this as "no trim needed" sends a body the provider refuses.
    return {
      body,
      cap,
      before: body.length,
      after: body.length,
      dropped: 0,
      droppedTools: [],
      droppedMemory: 0,
      droppedHistory: 0,
      overCap: true,
    };
  }
  const fitted = {
    ...(parsed as object),
    messages: [...leading, ...kept],
    ...(declared.length ? { tools } : {}),
  };
  const trimmed = JSON.stringify(fitted);
  return {
    body: trimmed,
    cap,
    before: body.length,
    after: trimmed.length,
    dropped,
    droppedTools,
    droppedMemory,
    droppedHistory,
    overCap: trimmed.length > cap,
  };
}

/**
 * Puts the ceiling in front of every outgoing request, so an oversized turn is trimmed
 * deliberately before the provider sees it, instead of being refused and retried blind.
 * Returns a function that takes the wrapper off again.
 */
export function enforceRequestBudget(
  log: (line: string) => void = (line) => console.log(line),
): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body;
    if (typeof body !== 'string') return original(input, init);
    const cap = requestCharacterCeiling(String(input));
    if (!cap) return original(input, init);
    const fitted = fitRequestBody(body, cap);
    if (!fitted) return original(input, init);
    log(
      `[budget] trimmed ${fitted.dropped} message(s) and ${fitted.droppedTools.length} tool(s)${fitted.droppedTools.length ? ` (${fitted.droppedTools.join(', ')})` : ''} ${fitted.before} -> ${fitted.after} characters of ${fitted.cap}${fitted.droppedMemory ? `, the saved memory block went first (${fitted.droppedMemory} characters)` : ''}${fitted.droppedHistory ? `, ${fitted.droppedHistory} earlier message(s) left out` : ''}${fitted.overCap ? ', still over the cap, not sent' : ''}`,
    );
    // A body still over the cap after every drop is a refusal the provider has already
    // Promised us. Sending it spends the round trip and fails the turn anyway.
    if (fitted.overCap) throw new Error(REQUEST_OVER_BUDGET);
    return original(input, { ...init, body: fitted.body });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

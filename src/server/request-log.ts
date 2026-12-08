/**
 * Measures what an outgoing model request actually carries, before it is sent.
 *
 * The free tier rejects a request over a fixed character budget, so the size of a
 * request is a product property, not a debugging detail: the same task has to be
 * measured again after every change to the prompt or the tool loadout. `describeRequest`
 * turns one serialized body into the lines that breakdown is read from.
 */
export type RequestPart = { role: string; characters: number; head: string };

/** The size a request body may not pass without the server log naming it. */
export const REQUEST_SIZE_LIMIT = 15_500;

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

export function describeRequest(url: string, body: string): string[] {
  const lines = [`[body] ${url} ${body.length} characters`];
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
    `[parts] total=${body.length} messages=${JSON.stringify(messages).length} tools=${JSON.stringify(tools).length} count=${tools.length}`,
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

/**
 * Measures every outgoing request and logs only what needs a person: a body over the budget
 * Once per new size, and any request that came back not ok. The breakdown itself stays behind
 * `enabled`, because it is for reading a single request, not for a running server.
 */
export function instrumentFetch(
  enabled: boolean,
  log: (line: string) => void = (line) => console.log(line),
): () => void {
  const original = globalThis.fetch;
  // How many outgoing requests are open right now, and the highest seen since start.
  // A provider that caps concurrent requests answers 429.
  // Without this number the cap looks like a failure of the request itself.
  // A streamed answer counts until its body closes.
  let inFlight = 0;
  let peak = 0;
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    const url = String(input);
    const body = init?.body;
    const provider = providerOf(url);
    const tally = tallyFor(provider);
    tally.requests += 1;
    const size = typeof body === 'string' ? body.length : 0;
    if (typeof body === 'string' && size > REQUEST_SIZE_LIMIT) {
      tally.overLimit += 1;
      if (!oversizeLogged.has(size)) {
        oversizeLogged.add(size);
        for (const line of describeRequest(url, body)) log(line);
      }
    }
    if (enabled && typeof body === 'string')
      for (const line of describeRequest(url, body)) log(line);
    inFlight += 1;
    if (inFlight > peak) peak = inFlight;
    if (enabled) log(`[inflight] ${provider} open=${inFlight} peak=${peak}`);
    let response: Response;
    try {
      response = await original(input as never, init as never);
    } catch (error) {
      inFlight -= 1;
      throw error;
    }
    if (!response.ok) {
      tally.failed += 1;
      if (response.status === 413) tally.rejected += 1;
      log(`[request] ${provider} failed ${response.status} at ${size} characters`);
      inFlight -= 1;
      return response;
    }
    const stream = response.body;
    if (!stream) {
      inFlight -= 1;
      return response;
    }
    // A streamed answer stays open after its headers arrive.
    // A provider counts it as concurrent until it closes, so the count is held until then.
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      inFlight -= 1;
      if (enabled) log(`[inflight] ${provider} closed open=${inFlight} peak=${peak}`);
    };
    const counted = stream.pipeThrough(
      new TransformStream({
        transform(chunk, controller) {
          controller.enqueue(chunk);
        },
        flush: settle,
        cancel: settle,
      }),
    );
    return new Response(counted, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }) as typeof globalThis.fetch;
  return () => {
    globalThis.fetch = original;
  };
}

import {
  ProviderBusy,
  providerWaitLimitMs,
  retryBackoffMs,
  serialHosts,
  serialized,
} from './request-queue.ts';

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
  const handle = async (input: unknown, init?: { body?: unknown; signal?: AbortSignal }) => {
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
    const response = await original(input as never, init as never);
    if (!response.ok) {
      tally.failed += 1;
      if (response.status === 413) tally.rejected += 1;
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
    const attempt = async () => {
      for (let tries = 0; ; tries += 1) {
        const response = await handle(input, bounded);
        if (response.status !== 429 || tries >= retryBackoffMs.length) return response;
        const wait = retryBackoffMs[tries]!;
        log(`[retry] ${host} attempt=${tries + 1} waited=${wait}ms`);
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    };
    return serialized(host, attempt)
      .then((response) => {
        const waited = Date.now() - started;
        if (waited > 50) log(`[queue] ${host} waited=${waited}ms`);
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

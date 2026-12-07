/**
 * Measures what an outgoing model request actually carries, before it is sent.
 *
 * The free tier rejects a request over a fixed character budget, so the size of a
 * request is a product property, not a debugging detail: the same task has to be
 * measured again after every change to the prompt or the tool loadout. `describeRequest`
 * turns one serialized body into the lines that breakdown is read from.
 */
export type RequestPart = { role: string; characters: number; head: string };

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
  lines.push(`[tools] ${sizes.slice(0, 8).map(([name, size]) => `${name}:${size}`).join(' ')}`);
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
 * Logs one breakdown per outgoing request. Off unless asked for: the server enables it
 * in development, and `NOD_REQUEST_LOG=on|off` decides anywhere else.
 */
export function instrumentFetch(
  enabled: boolean,
  log: (line: string) => void = (line) => console.log(line),
): () => void {
  const original = globalThis.fetch;
  if (!enabled) return () => {};
  globalThis.fetch = ((input: unknown, init?: { body?: unknown }) => {
    const body = init?.body;
    if (typeof body === 'string')
      for (const line of describeRequest(String(input), body)) log(line);
    return original(input as never, init as never);
  }) as typeof globalThis.fetch;
  return () => {
    globalThis.fetch = original;
  };
}

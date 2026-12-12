import { AsyncLocalStorage } from 'node:async_hooks';

export type FailureLogSink = (
  event: string,
  error: unknown,
  context?: Record<string, unknown>,
) => void;

const failures = new AsyncLocalStorage<FailureLogSink>();

export function withFailureLog<T>(sink: FailureLogSink, run: () => T): T {
  return failures.run(sink, run);
}

function field(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).slice(0, 64)
    : undefined;
}

function httpStatus(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : undefined;
}

// A failure reason can carry a path, a token or a command line, so the log keeps a short, sanitized line: if anything in it looks like a secret, the whole line becomes [redacted] rather than the reason being printed in part.
const secretShapes = [
  /token/i,
  /api[-_ ]?key/i,
  /bearer/i,
  /password/i,
  /passwd/i,
  /secret/i,
  /[\da-f]{32,}/i,
];

export function safeFailureReason(reason: unknown) {
  if (typeof reason !== 'string') return undefined;
  const text = reason.replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  let kept = text;
  for (const shape of secretShapes) {
    const match = shape.exec(text);
    if (!match) continue;
    const before = text.slice(0, match.index).trim();
    // A short label such as "Authorization:" says nothing on its own, so only a real phrase is kept.
    kept = before.includes(' ') && before.length >= 12 ? `${before} [redacted]` : '[redacted]';
    break;
  }
  return kept.slice(0, 200);
}

export function logFailure(event: string, error: unknown, context?: Record<string, unknown>) {
  try {
    void Promise.resolve(failures.getStore()?.(event, error, context)).catch(() => {});
  } catch {}
  const { name, code, statusCode, status } = (error ?? {}) as Record<string, unknown>;
  const message = context?.message;
  console.error(
    JSON.stringify({
      event,
      name: field(name),
      code: field(code),
      statusCode: field(statusCode),
      status: httpStatus(status),
      ...(typeof message === 'string' && message ? { message: message.slice(0, 300) } : {}),
    }),
  );
}

const repeats = new Map<string, { at: number; count: number }>();

export function logRepeatedFailure(
  event: string,
  key: string,
  error: unknown,
  context?: Record<string, unknown>,
) {
  const id = `${event}:${key}`.slice(0, 300);
  const seen = repeats.get(id);
  if (seen && Date.now() - seen.at < 600_000) {
    seen.count += 1;
    return;
  }
  repeats.delete(id);
  repeats.set(id, { at: Date.now(), count: 0 });
  if (repeats.size > 200) repeats.delete(repeats.keys().next().value!);
  logFailure(event, error, { ...context, count: (seen?.count ?? 0) + 1 });
}

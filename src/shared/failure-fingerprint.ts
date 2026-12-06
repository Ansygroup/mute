export interface FailureLike {
  name?: unknown;
  message?: unknown;
  stack?: unknown;
}

const hexId = /\b[0-9a-f]{8,}\b/gi;
const uuid = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const quoted = /'[^']*'|"[^"]*"|`[^`]*`/g;
const absolutePath = /(?:[A-Za-z]:\\|\/)[^\s:()]+/g;
const digits = /\d+/g;
const spaces = /\s+/g;

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function normalisedMessage(message: string): string {
  return message
    .replace(uuid, 'ID')
    .replace(hexId, 'ID')
    .replace(quoted, 'S')
    .replace(absolutePath, 'PATH')
    .replace(digits, 'N')
    .replace(spaces, ' ')
    .trim()
    .slice(0, 200);
}

export function topFrame(stack: string): string {
  for (const line of stack.split('\n')) {
    const match = /^\s*at\s+(.+)$/.exec(line);
    if (!match) continue;
    return match[1]!
      .replace(/\(.*\)$/, '')
      .replace(absolutePath, 'PATH')
      .replace(digits, 'N')
      .replace(spaces, ' ')
      .trim()
      .slice(0, 160);
  }
  return '';
}

export function failureFingerprint(failure: FailureLike): string {
  const name = text(failure.name).trim().slice(0, 80) || 'Error';
  const message = normalisedMessage(text(failure.message));
  const frame = topFrame(text(failure.stack));
  const input = `${name}\n${message}\n${frame}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function failureTitle(failure: FailureLike): string {
  const name = text(failure.name).trim().slice(0, 80) || 'Error';
  const message = text(failure.message).replace(spaces, ' ').trim();
  return (message ? `${name}: ${message}` : name).slice(0, 160);
}

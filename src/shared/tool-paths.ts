/**
 * The paths a tool call names, and nothing else. The owner's arguments are never stored: a tool
 * call can carry a token, a password or a whole file, so only the path-shaped strings are kept.
 * A string that looks like a secret is dropped rather than stored, and the list is short.
 */
export const toolPathLimit = 10;

const secretish =
  /(password|passwd|passphrase|token|secret|api[-_]?key|access[-_]?key|bearer|cvv|cvc|private[-_]?key|session[-_]?id|credential)/i;
const blob = /[A-Za-z0-9+/=_-]{40,}/;
const url = /^[a-z][a-z0-9+.-]*:\/\//i;
const extension = /\.[a-z0-9]{1,8}$/i;
const rooted = /^(?:\.{1,2}\/|\/|~\/)/;
const knownRoot = /^(?:src|tests|test|docs|scripts|app|lib|packages|assets|public|config)\//i;

function trim(token: string) {
  return token
    .replace(/^[("'`[{<]+/, '')
    .replace(/[)"'`\]}>.,;:!?]+$/, '')
    .replace(/:\d+(?::\d+)?$/, '');
}

export function isToolPath(token: string) {
  if (token.length < 2 || token.length > 200) return false;
  if (/\s/.test(token)) return false;
  if (url.test(token)) return false;
  if (secretish.test(token) || blob.test(token)) return false;
  if (rooted.test(token) || knownRoot.test(token)) return true;
  return token.includes('/') && extension.test(token);
}

export function pathsFromArguments(value: unknown, limit = toolPathLimit): string[] {
  const found: string[] = [];
  const visit = (node: unknown) => {
    if (found.length >= limit) return;
    if (typeof node === 'string') {
      for (const raw of node.split(/\s+/)) {
        const token = trim(raw);
        if (!token || !isToolPath(token)) continue;
        if (found.includes(token)) continue;
        found.push(token);
        if (found.length >= limit) return;
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node && typeof node === 'object') for (const item of Object.values(node)) visit(item);
  };
  visit(value);
  return found;
}

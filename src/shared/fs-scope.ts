export interface ScopeDecision {
  allowed: boolean;
  reason?: string;
}

export function resolvePath(path: string): string {
  if (!path.startsWith('/'))
    throw new Error(
      'A sandbox path must be absolute, so it is resolved against the filesystem root.',
    );
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return '/' + parts.join('/');
}

export function isInside(root: string, target: string): boolean {
  const base = resolvePath(root);
  const path = resolvePath(target);
  if (base === '/') return true;
  return path === base || path.startsWith(base + '/');
}

export function checkWrite(root: string, target: string): ScopeDecision {
  if (isInside(root, target)) return { allowed: true };
  return {
    allowed: false,
    reason: 'This task writes only inside its own work directory.',
  };
}

export function checkRead(root: string, target: string, granted: string[] = []): ScopeDecision {
  if (isInside(root, target)) return { allowed: true };
  if (granted.some((path) => isInside(path, target))) return { allowed: true };
  return {
    allowed: false,
    reason: 'This path was not given to the task, so it is not readable.',
  };
}

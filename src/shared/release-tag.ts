export interface ReleaseParts {
  name?: unknown;
  version?: unknown;
  commit?: unknown;
}

export interface ParsedRelease {
  name: string;
  version: string;
  commit: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function releaseTag(parts: ReleaseParts): string {
  const name = slug(text(parts.name)) || 'app';
  const version = text(parts.version) || '0.0.0';
  const commit = text(parts.commit).slice(0, 12);
  return commit ? `${name}@${version}+${commit}` : `${name}@${version}`;
}

export function parseReleaseTag(tag: string): ParsedRelease {
  const match = /^([a-z0-9-]+)@([^+]+)(?:\+(.+))?$/.exec(text(tag));
  if (!match) throw new Error('A release tag looks like name@version+commit.');
  return { name: match[1]!, version: match[2]!, commit: match[3] ?? '' };
}

export function sameRelease(left: string, right: string): boolean {
  try {
    const first = parseReleaseTag(left);
    const second = parseReleaseTag(right);
    return (
      first.name === second.name &&
      first.version === second.version &&
      first.commit === second.commit
    );
  } catch {
    return false;
  }
}

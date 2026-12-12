// The newest version a file is known to have in this browser. A restore keeps the artifact id and
// Replaces the bytes behind it, so every view of that file keys its URL on this number to fetch
// Them again instead of showing what it already had.
const versions = new Map<string, number>();
const listeners = new Set<() => void>();
let tick = 0;

export function noteArtifactVersion(id: string, version: number) {
  if (!id || !Number.isInteger(version) || version < 1) return;
  if (versions.get(id) === version) return;
  versions.set(id, version);
  tick += 1;
  for (const listener of listeners) listener();
}

export function artifactVersion(id: string | undefined) {
  return id ? versions.get(id) : undefined;
}

export function artifactVersionTick() {
  return tick;
}

export function subscribeArtifactVersions(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

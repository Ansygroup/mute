import { useSyncExternalStore } from 'react';
import { artifactVersionTick, subscribeArtifactVersions } from './artifact-versions';

// Re-renders a view of a file when a restore changes the version it should load.
export function useArtifactVersionTick() {
  return useSyncExternalStore(
    subscribeArtifactVersions,
    artifactVersionTick,
    artifactVersionTick,
  );
}

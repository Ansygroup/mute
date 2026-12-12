import { useCallback, useEffect, useState } from 'react';
import type { Artifact } from '../../shared/contracts';
import { api, errorMessage, post } from '../lib/api';
import { noteArtifactVersion } from '../lib/artifact-versions';
import { fileSize } from '../lib/attachment-kind';
import { formatDateTime, formatFullDateTime, useDateFormat } from '../lib/date-format';
import { Button } from './ui';

export interface ArtifactVersionRow {
  version: number;
  size: number;
  mimeType: string;
  source: 'upload' | 'publish' | 'store' | 'restore';
  createdAt: string;
}

const sourceWords: Record<ArtifactVersionRow['source'], string> = {
  upload: 'Uploaded',
  publish: 'Saved',
  store: 'Attached',
  restore: 'Restored',
};

// The versions of one file, shown in the conversation on the file itself. A restore adds a version
// and leaves the later ones alone, so the wording says so instead of promising a rollback.
export function ArtifactVersions({ artifact }: { artifact: Artifact }) {
  const format = useDateFormat();
  const [versions, setVersions] = useState<ArtifactVersionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [restoring, setRestoring] = useState(0);
  const id = artifact.id;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const body = await api<{ versions: ArtifactVersionRow[] }>(
        `/api/artifacts/${id}/versions`,
        signal ? { signal } : {},
      );
      setVersions(body.versions);
      return body.versions;
    },
    [id],
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailure('');
    load(controller.signal)
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [load]);

  if (loading)
    return (
      <p className="artifact-versions-status" role="status">
        Loading versions…
      </p>
    );
  if (!versions.length)
    return (
      <p className="artifact-versions-status" role="status">
        Versions are unavailable right now.
      </p>
    );
  const newest = versions[0].version;
  const restore = async (version: number) => {
    setRestoring(version);
    setFailure('');
    try {
      const result = await post<{ version: number }>(
        `/api/artifacts/${id}/versions/${version}/restore`,
      );
      noteArtifactVersion(id, result.version);
      await load();
    } catch (cause) {
      setFailure(errorMessage(cause));
    } finally {
      setRestoring(0);
    }
  };
  return (
    <div className="artifact-versions">
      <p className="artifact-versions-heading">Versions</p>
      <p className="artifact-versions-hint">
        Restoring adds a new version. Nothing is deleted.
      </p>
      <ol className="artifact-versions-list">
        {versions.map((row) => (
          <li
            key={row.version}
            className="artifact-versions-row"
            aria-current={row.version === newest ? 'true' : undefined}
          >
            <span className="artifact-versions-number">v{row.version}</span>
            <span className="artifact-versions-meta">
              <span title={formatFullDateTime(row.createdAt, format)}>
                {formatDateTime(row.createdAt, format)}
              </span>
              {' · '}
              {fileSize(row.size)}
              {' · '}
              {sourceWords[row.source] ?? row.source}
            </span>
            {row.version === newest ? (
              <span className="artifact-versions-current">Current</span>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={restoring > 0}
                aria-label={`Restore version ${row.version} of ${artifact.name} as a new version`}
                onClick={() => void restore(row.version)}
              >
                {restoring === row.version ? 'Restoring…' : 'Restore as new version'}
              </Button>
            )}
          </li>
        ))}
      </ol>
      {failure && (
        <p className="artifact-versions-failure" role="status">
          {failure}
        </p>
      )}
    </div>
  );
}

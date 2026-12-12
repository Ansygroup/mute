import { artifactVersion } from './artifact-versions';

export function ownedArtifactUrl(url: string) {
  return /^\/api\/artifacts\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
    url,
  );
}

export function localPreviewUrl(url: string) {
  return url.startsWith('blob:');
}

export function artifactIdFromUrl(url: string) {
  const match = /^\/api\/artifacts\/([a-f0-9-]{36})(?:[?#].*)?$/i.exec(url);
  return match?.[1].toLowerCase();
}

// The URL to load or download a file from. A restore keeps the artifact id and replaces its bytes,
// So the newest version this browser knows about is part of the URL: without it a preview can show
// The bytes it already had while the version list shows the new one.
export function artifactDisplayUrl(url: string) {
  const id = artifactIdFromUrl(url);
  const version = id ? artifactVersion(id) : undefined;
  if (!version) return url;
  return `${url}${url.includes('?') ? '&' : '?'}v=${version}`;
}

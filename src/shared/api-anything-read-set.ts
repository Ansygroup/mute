import { isPublicIpv4Address } from './public-address.ts';
import readSet from './api-anything-read-set.json' with { type: 'json' };

// Keyed by the host each read reaches, as recorded from the pinned package.
export type ApiAnythingSiteReadSet = Record<string, { get: string[]; post: string[] }>;

export interface ApiAnythingReadSet {
  package: string;
  version: string;
  sites: Record<string, ApiAnythingSiteReadSet>;
}

const hostName = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const operationNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

function publicHost(value: unknown, site: string): string {
  const host = typeof value === 'string' ? value.toLowerCase() : '';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    if (!isPublicIpv4Address(host))
      throw new Error(`${site}: ${host} is not a public address, so it cannot be a read host.`);
    return host;
  }
  if (!hostName.test(host))
    throw new Error(`${site}: ${JSON.stringify(value)} is not a public host name.`);
  return host;
}

function operations(value: unknown, site: string, host: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    throw new Error(`${site} ${host}: list operations as an array of names.`);
  return value.map((name) => {
    if (typeof name !== 'string' || !operationNamePattern.test(name))
      throw new Error(`${site} ${host}: ${JSON.stringify(name)} is not an operation name.`);
    return name;
  });
}

/**
 * Builds the read set from api-anything site specs. Only operations the package marks
 * read-only are kept, and every one of them must reach a public host over HTTPS.
 */
export function buildApiAnythingReadSet(input: {
  package: string;
  version: string;
  sites: { name?: unknown; operations?: unknown }[];
}): ApiAnythingReadSet {
  if (typeof input.package !== 'string' || typeof input.version !== 'string')
    throw new Error('The read set needs the package name and version it was built from.');
  if (!Array.isArray(input.sites)) throw new Error('The read set needs the package sites.');
  const sites: Record<string, ApiAnythingSiteReadSet> = {};
  for (const site of input.sites) {
    const siteName = typeof site.name === 'string' ? site.name : '';
    if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(siteName))
      throw new Error(`The read set has a site without a valid name: ${JSON.stringify(siteName)}.`);
    const byHost: ApiAnythingSiteReadSet = {};
    const seen = new Set<string>();
    for (const operation of (site.operations ?? []) as Record<string, unknown>[]) {
      const request = (operation.request ?? {}) as Record<string, unknown>;
      const method = request.method;
      if (method !== 'GET' && method !== 'POST')
        throw new Error(
          `${siteName}: ${String(operation.name)} uses ${String(method)}, not a read.`,
        );
      if (operation.readOnly !== true)
        throw new Error(
          `${siteName}: ${String(operation.name)} is not marked read-only, so it cannot be a reach read.`,
        );
      const url = new URL(String(request.url));
      if (url.protocol !== 'https:')
        throw new Error(`${siteName}: ${String(operation.name)} does not use HTTPS.`);
      const host = publicHost(url.hostname, siteName);
      const operationName = operation.name;
      if (typeof operationName !== 'string' || !operationNamePattern.test(operationName))
        throw new Error(`${siteName}: an operation has no usable name.`);
      if (seen.has(operationName))
        throw new Error(`${siteName}: ${operationName} is declared twice.`);
      seen.add(operationName);
      const entry = (byHost[host] ??= { get: [], post: [] });
      entry[method === 'GET' ? 'get' : 'post'].push(operationName);
    }
    for (const entry of Object.values(byHost)) {
      entry.get.sort();
      entry.post.sort();
    }
    sites[siteName] = byHost;
  }
  return { package: input.package, version: input.version, sites };
}

/** The host a pinned read reaches, or undefined when the package does not declare that read. */
export function apiAnythingReadHost(
  readSet: ApiAnythingReadSet,
  site: string,
  operation: string,
): string | undefined {
  const siteReads = readSet.sites[site];
  if (!siteReads) return undefined;
  for (const [host, entry] of Object.entries(siteReads))
    if (entry.get.includes(operation) || entry.post.includes(operation)) return host;
  return undefined;
}

/** Checks the shipped read set: every host is public and every operation is a name. */
export function validateApiAnythingReadSet(value: unknown): ApiAnythingReadSet {
  const candidate = value as Partial<ApiAnythingReadSet> | undefined;
  if (typeof candidate?.package !== 'string' || typeof candidate.version !== 'string')
    throw new Error('The reach read set needs the package name and version it was built from.');
  if (!candidate.sites || typeof candidate.sites !== 'object')
    throw new Error('The reach read set needs its sites.');
  const sites: Record<string, ApiAnythingSiteReadSet> = {};
  for (const [site, hosts] of Object.entries(candidate.sites)) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(site))
      throw new Error(`The reach read set has a site without a valid name: ${site}.`);
    const byHost: ApiAnythingSiteReadSet = {};
    for (const [host, entry] of Object.entries(hosts as ApiAnythingSiteReadSet)) {
      const checked = publicHost(host, site);
      byHost[checked] = {
        get: operations((entry as { get?: unknown })?.get, site, checked),
        post: operations((entry as { post?: unknown })?.post, site, checked),
      };
    }
    sites[site] = byHost;
  }
  return { package: candidate.package, version: candidate.version, sites };
}

export const apiAnythingReadSet = validateApiAnythingReadSet(readSet);

export interface EgressPolicy {
  hosts: string[];
}

export function egressPolicy(value: string | undefined): EgressPolicy | undefined {
  if (value === undefined) return undefined;
  const hosts = value
    .split(',')
    .map((host) => host.trim().toLowerCase().replace(/\.$/, ''))
    .filter((host) => host !== '');
  if (!hosts.length) return undefined;
  for (const host of hosts) {
    if (!/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host))
      throw new Error(
        `The egress allowlist entry ${host} is not a host name. Use a name such as example.com or *.example.com.`,
      );
  }
  return { hosts: [...new Set(hosts)] };
}

export function egressHostAllowed(hostname: string, policy: EgressPolicy): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  return policy.hosts.some((entry) =>
    entry.startsWith('*.') ? host.endsWith(entry.slice(1)) : host === entry,
  );
}

export function egressBlockedReason(value: string, policy?: EgressPolicy): string | undefined {
  if (!policy) return undefined;
  let host: string;
  try {
    host = new URL(value).hostname;
  } catch {
    return undefined;
  }
  if (egressHostAllowed(host, policy)) return undefined;
  return `${host.replace(/^\[|\]$/g, '')} is not on the egress allowlist.`;
}

export type Sensitivity = 'public' | 'internal' | 'private';

const ranks: Record<Sensitivity, number> = { public: 0, internal: 1, private: 2 };

export function sensitivityRank(sensitivity: Sensitivity): number {
  return ranks[sensitivity];
}

export function strictestSensitivity(...values: Sensitivity[]): Sensitivity {
  return values.reduce<Sensitivity>(
    (strictest, value) => (ranks[value] > ranks[strictest] ? value : strictest),
    'public',
  );
}

export interface ProviderTerms {
  free: boolean;
  trainsOnData?: boolean;
}

export function mayUseFreeProvider(sensitivity: Sensitivity, provider: ProviderTerms): boolean {
  if (!provider.free) return true;
  if (sensitivity !== 'public') return false;
  return provider.trainsOnData === false;
}

export function freeProviderReason(
  sensitivity: Sensitivity,
  provider: ProviderTerms,
): string | undefined {
  if (!provider.free) return undefined;
  if (sensitivity !== 'public')
    return `This request is ${sensitivity}, so it is never sent to a free provider.`;
  if (provider.trainsOnData === true)
    return 'This free provider trains on what it receives, so the request is not sent to it.';
  if (provider.trainsOnData === undefined)
    return 'It is unknown whether this free provider trains on what it receives, so the request is not sent to it.';
  return undefined;
}

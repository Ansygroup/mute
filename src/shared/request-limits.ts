export interface RequestPolicy {
  connectMs: number;
  totalMs: number;
  maxRetries: number;
}

export const defaultRequestPolicy: RequestPolicy = {
  connectMs: 10_000,
  totalMs: 60_000,
  maxRetries: 2,
};

const writeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function retryDelayMs(attempt: number, baseMs = 500, capMs = 8_000): number {
  if (!Number.isInteger(attempt) || attempt < 0)
    throw new Error('The retry attempt must be a whole number from zero.');
  return Math.min(capMs, baseMs * 2 ** attempt);
}

export function mayRetry(method: string, attempt: number, policy: RequestPolicy): boolean {
  if (writeMethods.has(method.toUpperCase())) return false;
  return attempt < policy.maxRetries;
}

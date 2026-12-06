export interface RetryPolicy {
  attempts: number;
  baseMs: number;
  maxMs: number;
}

export const defaultRetryPolicy: RetryPolicy = { attempts: 3, baseMs: 500, maxMs: 8_000 };

const retryableStatuses = new Set([408, 425, 429, 500, 502, 503, 504]);

const retryableNames = new Set([
  'APIConnectionError',
  'APIConnectionTimeoutError',
  'FetchError',
  'TimeoutError',
]);

const retryableCodes = new Set(['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

export interface Failure {
  status?: number;
  name?: string;
  code?: string;
}

export function retryableStatus(status: number): boolean {
  return retryableStatuses.has(status);
}

export function retryableFailure(failure: Failure): boolean {
  if (failure.status !== undefined) return retryableStatus(failure.status);
  if (failure.name !== undefined && retryableNames.has(failure.name)) return true;
  return failure.code !== undefined && retryableCodes.has(failure.code);
}

export function backoffWindow(attempt: number, policy: RetryPolicy = defaultRetryPolicy): number {
  const step = Math.max(1, Math.trunc(attempt));
  return Math.min(policy.maxMs, policy.baseMs * 2 ** (step - 1));
}

export function backoffDelay(
  attempt: number,
  policy: RetryPolicy = defaultRetryPolicy,
  random: () => number = Math.random,
): number {
  const window = backoffWindow(attempt, policy);
  return Math.min(window, Math.max(0, Math.floor(random() * window)));
}

export function retryAllowed(attempt: number, policy: RetryPolicy = defaultRetryPolicy): boolean {
  return Math.trunc(attempt) < policy.attempts;
}

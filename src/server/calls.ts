export interface OutboundCallPolicy {
  enabled: boolean;
  allowlist: readonly string[];
  testNumbers: readonly string[];
}

export interface OutboundCallRequest {
  to: string;
  from: string;
  purpose: string;
}

export interface OutboundCallConfirmation extends OutboundCallRequest {
  used: boolean;
}

export type OutboundCallDecision =
  | { allowed: true; test: boolean; to: string }
  | {
      allowed: false;
      reason:
        | 'disabled'
        | 'invalid_number'
        | 'not_allowlisted'
        | 'needs_confirmation'
        | 'confirmation_mismatch'
        | 'confirmation_used';
    };

export function normalizePhoneNumber(value: string) {
  const compact = value.trim().replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{6,14}$/.test(compact) ? compact : undefined;
}

export function outboundCallDecision(
  policy: OutboundCallPolicy,
  request: OutboundCallRequest,
  confirmation?: OutboundCallConfirmation,
): OutboundCallDecision {
  if (!policy.enabled) return { allowed: false, reason: 'disabled' };
  const to = normalizePhoneNumber(request.to);
  const from = normalizePhoneNumber(request.from);
  if (!to || !from) return { allowed: false, reason: 'invalid_number' };
  if (policy.testNumbers.some((number) => normalizePhoneNumber(number) === to))
    return { allowed: true, test: true, to };
  if (!policy.allowlist.some((number) => normalizePhoneNumber(number) === to))
    return { allowed: false, reason: 'not_allowlisted' };
  if (!confirmation) return { allowed: false, reason: 'needs_confirmation' };
  if (confirmation.used) return { allowed: false, reason: 'confirmation_used' };
  if (
    normalizePhoneNumber(confirmation.to) !== to ||
    normalizePhoneNumber(confirmation.from) !== from ||
    confirmation.purpose.trim() !== request.purpose.trim()
  )
    return { allowed: false, reason: 'confirmation_mismatch' };
  return { allowed: true, test: false, to };
}

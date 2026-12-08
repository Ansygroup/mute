export type AlertReason = 'new' | 'regressed' | 'window';

export interface AlertState {
  status: 'failing' | 'resolved';
  lastAlertAt: number | null;
}

export interface AlertInput {
  previous: AlertState | null;
  next: AlertState;
  now: number;
  windowMs: number;
}

export interface AlertDecision {
  alert: boolean;
  reason: AlertReason | null;
}

export function shouldAlert(input: AlertInput): AlertDecision {
  const { previous, next, now, windowMs } = input;
  if (!Number.isFinite(windowMs) || windowMs < 0)
    throw new Error('The alert window must be zero or more milliseconds.');
  if (next.status === 'resolved') return { alert: false, reason: null };
  if (!previous) return { alert: true, reason: 'new' };
  if (previous.status === 'resolved') return { alert: true, reason: 'regressed' };
  if (previous.lastAlertAt === null) return { alert: true, reason: 'window' };
  if (now - previous.lastAlertAt >= windowMs) return { alert: true, reason: 'window' };
  return { alert: false, reason: null };
}

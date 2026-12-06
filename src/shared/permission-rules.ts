export type PermissionRuleEffect = 'allow' | 'ask';

export interface PermissionRule {
  id: string;
  effect: PermissionRuleEffect;
  /** Exact action name (e.g. "NOD_schedule_create") or "any". */
  action: string;
  /** Empty matches every call; otherwise a case-insensitive substring of the canonical arguments. */
  qualifier: string;
  note: string;
  createdAt: string;
  expiresAt: string | null;
  useCount: number;
  lastUsedAt: string | null;
}

export type PermissionRuleEffect = 'allow' | 'ask';

export interface PermissionRule {
  id: string;
  effect: PermissionRuleEffect;
  /** Exact action name (e.g. "NOD_schedule_create") or "any". */
  action: string;
  /**
   * Empty matches every call; otherwise the exact command this rule covers, compared after trimming
   * and collapsing spaces. A command that chains, pipes or substitutes never matches.
   */
  qualifier: string;
  note: string;
  createdAt: string;
  expiresAt: string | null;
  useCount: number;
  lastUsedAt: string | null;
}
// Probe marker: this line exists only so the pull-request check runs on the main tree.

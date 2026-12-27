// Original module, written 2026-12-26 for the Mute detach track (local only).
// Not copied from the repository; it only encodes the action-name inventory
// counted by text search over detach-rebuild-fresh/work (see REPORT.md).
//
// Problem (HOLD item 1 in detach-rebuild-fresh/REPORT.md): stored approvals
// and permission rules are keyed by exact action name. The rename changed
// NOD_<action> to MUTE_<action>, so a rule stored under the old name no
// longer matches the incoming new name and is silently orphaned.
//
// Design rules, in order of importance:
//  1. Fail closed. Only a closed allowlist of known canonical actions is
//     rewritten. An unknown NOD_* name is returned unchanged, so it matches
//     nothing new and the user is asked again instead of an old grant being
//     stretched onto an action nobody reviewed.
//  2. Exact and case-sensitive. Stored keys were written as an uppercase
//     prefix plus a lowercase snake_case suffix (e.g. NOD_workspace_command).
//     Anything else (NOD_WORKSPACE_COMMAND, nod_workspace_command, embedded
//     whitespace inside the name) is not a stored key we recognise.
//  3. Environment-style names are never touched: NOD_AUTH_TOKEN is not an
//     action, and the allowlist check is what keeps it out.
//  4. "any" and already-canonical MUTE_* names pass through (trimmed).
//  5. Pure functions, no I/O. Callers decide whether to dual-read on every
//     lookup or to migrate stored rows once; both use the same mapping.

/**
 * Canonical action names present under src/ in the detach tree
 * (text count 2026-12-26: 24 exact names). Test-only fixtures
 * (MUTE_synthetic_action, MUTE_reaction_fixture, ...) are deliberately
 * excluded: no stored user rule can legitimately reference them.
 */
export const CANONICAL_ACTIONS = Object.freeze([
  'MUTE_app_connect',
  'MUTE_browser',
  'MUTE_bug_report_send',
  'MUTE_checkout',
  'MUTE_limits_update',
  'MUTE_memory_control',
  'MUTE_memory_forget',
  'MUTE_memory_save',
  'MUTE_model_select',
  'MUTE_notification_preferences_update',
  'MUTE_pay',
  'MUTE_payment',
  'MUTE_purchase',
  'MUTE_read_source',
  'MUTE_rules',
  'MUTE_schedule_cancel',
  'MUTE_schedule_create',
  'MUTE_schedule_pause',
  'MUTE_schedule_update',
  'MUTE_sign_in',
  'MUTE_vault_allow',
  'MUTE_vault_payment',
  'MUTE_voice_call',
  'MUTE_workspace_command',
]);

/**
 * Prefix families the code matches with startsWith (action-presentation,
 * approvals): a stored or incoming name in one of these families maps by
 * prefix even if the exact suffix is newer than this list. The suffix must
 * still be lowercase snake_case, so this cannot swallow an env-style name.
 */
export const CANONICAL_ACTION_PREFIXES = Object.freeze([
  'MUTE_memory_',
  'MUTE_schedule_',
]);

const canonical = new Set(CANONICAL_ACTIONS);
const LEGACY_PREFIX = 'NOD_';
const CANONICAL_PREFIX = 'MUTE_';
const SUFFIX = /^[a-z][a-z0-9_]*$/;

/** True only for a legacy name this module is willing to rewrite. */
export function isLegacyStoredAction(action) {
  return normalizeStoredAction(action) !== (typeof action === 'string' ? action.trim() : action);
}

/**
 * Map one stored action name to its canonical form.
 * Non-strings and unrecognised names are returned as-is (trimmed if string),
 * never guessed at.
 */
export function normalizeStoredAction(action) {
  if (typeof action !== 'string') return action;
  const name = action.trim();
  if (name === 'any' || canonical.has(name)) return name;
  if (!name.startsWith(LEGACY_PREFIX)) return name;
  const suffix = name.slice(LEGACY_PREFIX.length);
  if (!SUFFIX.test(suffix)) return name;
  const candidate = CANONICAL_PREFIX + suffix;
  if (canonical.has(candidate)) return candidate;
  if (CANONICAL_ACTION_PREFIXES.some((prefix) => candidate.startsWith(prefix))) return candidate;
  return name;
}

/**
 * Dual-read comparison: does a stored rule action cover an incoming action?
 * Both sides are normalised, so old-rule/new-call and new-rule/old-call
 * (a downgrade or a mixed-version fleet) behave the same. "any" covers all.
 */
export function storedActionMatches(storedAction, incomingAction) {
  const stored = normalizeStoredAction(storedAction);
  if (stored === 'any') return true;
  return stored === normalizeStoredAction(incomingAction);
}

/**
 * Normalise one permission-rule-like record without mutating it.
 * Returns { rule, changed } where rule is a shallow copy.
 */
export function normalizeRule(rule) {
  if (!rule || typeof rule !== 'object' || typeof rule.action !== 'string') {
    return { rule, changed: false };
  }
  const action = normalizeStoredAction(rule.action);
  if (action === rule.action) return { rule, changed: false };
  return { rule: { ...rule, action }, changed: true };
}

/**
 * Normalise a list of stored rules and resolve collisions the rename creates.
 *
 * A collision is two rules that, after normalisation, share
 * (effect-independent) action + qualifier. Resolution is fail-closed:
 *  - an "ask" rule beats an "allow" rule for the same action+qualifier,
 *    because the user explicitly tightening a rule must not be undone by an
 *    older, looser grant resurfacing under the new name;
 *  - between rules of the same effect, the first occurrence wins and later
 *    duplicates are reported as dropped, never silently merged (their
 *    useCount/expiry histories differ and merging them invents data).
 *
 * Returns { rules, changed, dropped } — dropped entries carry the original
 * rule and the reason, so a migration can log exactly what it removed.
 */
export function normalizeRules(rules) {
  const out = [];
  const dropped = [];
  const indexByKey = new Map();
  let changed = 0;
  for (const original of rules ?? []) {
    const { rule, changed: didChange } = normalizeRule(original);
    if (didChange) changed += 1;
    if (!rule || typeof rule !== 'object' || typeof rule.action !== 'string') {
      out.push(rule);
      continue;
    }
    const key = `${rule.action}\n${typeof rule.qualifier === 'string' ? rule.qualifier.trim() : ''}`;
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, out.length);
      out.push(rule);
      continue;
    }
    const existing = out[existingIndex];
    if (existing.effect === 'allow' && rule.effect === 'ask') {
      dropped.push({ rule: existing, reason: 'superseded-by-ask-after-rename' });
      out[existingIndex] = rule;
    } else {
      dropped.push({ rule, reason: 'duplicate-after-rename' });
    }
  }
  return { rules: out, changed, dropped };
}

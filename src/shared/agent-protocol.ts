// agent-protocol.ts — model-neutral internal collaboration kernel.
// Written by Muse for Ansy (2026-12-25), in our own words.
// Idea informed by reading lucataco/cloudex (MIT, commit
// 40cf25c50d4e6a049c1982fe812dbce6e0db8380): isolated agent sessions,
// event streams, follow-up/steer/interrupt, and provider keys kept
// outside the sandbox. No upstream code, text, scripts or assets copied.
// If any ever are, keep its LICENSE verbatim and add a THIRD_PARTY line.
//
// Pure: no I/O, no clock reads, no provider SDKs. Callers inject `now`,
// persist envelopes/audit entries, and enforce the decision returned here.

export type AgentKind = 'muse' | 'instinct' | 'mute' | 'oca' | 'external_model' | 'human';
export type EnvelopeKind =
  | 'task'
  | 'message'
  | 'status'
  | 'review_request'
  | 'review_result'
  | 'handoff'
  | 'approval_request'
  | 'approval_decision'
  | 'cancel'
  | 'stop_all';

export type TaskState =
  | 'proposed'
  | 'accepted'
  | 'running'
  | 'blocked'
  | 'in_review'
  | 'changes_requested'
  | 'approved'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'expired';

export interface AgentIdentity {
  id: string;
  kind: AgentKind;
  /** Display only. Routing and trust never depend on provider/model names. */
  provider?: string;
  model?: string;
  capabilities: string[];
}

export interface ArtifactRef {
  path: string;
  sha256: string;
  bytes: number;
}

export interface Bounds {
  actions: string[];
  resources: string[];
  recipients: string[];
  expiresAt: number;
  maxParallel: number;
}

export interface Envelope {
  version: 1;
  id: string;
  correlationId: string;
  parentId?: string;
  sequence: number;
  kind: EnvelopeKind;
  from: AgentIdentity;
  to: AgentIdentity;
  project: string;
  lane: string;
  baseCommit?: string;
  summary: string;
  scope: string[];
  bounds: Bounds;
  artifacts: ArtifactRef[];
  evidence: string[];
  idempotencyKey: string;
  createdAt: number;
  expiresAt: number;
  /** Hash of the exact consequential action, when approval is requested. */
  actionHash?: string;
  flags?: {
    money?: boolean;
    publish?: boolean;
    peopleData?: boolean;
    accountOrKey?: boolean;
    destructive?: boolean;
  };
}

export interface Claim {
  agentId: string;
  project: string;
  resources: string[];
  expiresAt: number;
}

export type EnvelopeFlags = NonNullable<Envelope['flags']>;

/**
 * Actions that carry a consequence Ansy answers for, whatever the caller declared.
 *
 * The five flags above are the guarantee, and they only hold when the caller sets them. An
 * envelope that lists `pay` in its bounds and leaves `flags` empty was routed by the flag table
 * alone, so the consequence passed as an ordinary in-bounds action. The derivation reads the
 * action itself as well, so a forgotten flag costs an ask instead of a payment.
 *
 * Matching is on the last dotted segment, lowercased and split on dashes: `pay`, `tools.pay`,
 * `stripe_pay` and `pay-invoice` all reach `pay`. Splitting on words rather than looking for a
 * substring is what keeps `prepaid` out, and a name that splits into a listed word asks Ansy
 * rather than passing, which is the direction this is allowed to be wrong in. This is deliberately
 * narrow: a floor under the flags, not a classifier. An action this list has never seen is still
 * covered by the envelope's own flags and bounds.
 */
const CONSEQUENTIAL_ACTIONS: Record<string, keyof EnvelopeFlags> = {
  pay: 'money',
  purchase: 'money',
  book: 'money',
  publish: 'publish',
  deploy: 'publish',
  delete: 'destructive',
  'rotate-key': 'accountOrKey',
  'send-as-user': 'peopleData',
};

/** Every dash-delimited run of words in the action's last segment: `stripe_pay` gives `stripe`, `pay`. */
function actionNames(action: string): string[] {
  const segment = action.trim().toLowerCase().split('.').pop() ?? '';
  const parts = segment.replaceAll('_', '-').split('-');
  const names = new Set<string>();
  for (let start = 0; start < parts.length; start += 1)
    for (let end = start + 1; end <= parts.length; end += 1)
      names.add(parts.slice(start, end).join('-'));
  return [...names];
}

/** The flags an action carries by name, whatever the envelope declares. */
export function deriveFlags(action: string): EnvelopeFlags {
  const flags: EnvelopeFlags = {};
  for (const name of actionNames(action)) {
    const flag = CONSEQUENTIAL_ACTIONS[name];
    if (flag) flags[flag] = true;
  }
  return flags;
}

/** Whether the action itself carries a consequence, independent of any envelope. */
export function isConsequential(action: string): boolean {
  return Object.keys(deriveFlags(action)).length > 0;
}

export type RouteDecision = 'allow' | 'ask_ansy' | 'deny';
export type RouteReason =
  | 'within_bounds'
  | 'invalid_envelope'
  | 'expired'
  | 'self_approval_forbidden'
  | 'always_ask_money'
  | 'always_ask_publish'
  | 'always_ask_people_data'
  | 'always_ask_account_or_key'
  | 'destructive_needs_ansy'
  | 'outside_bounds'
  | 'claim_conflict'
  | 'untrusted_instruction_escalation';

const TRANSITIONS: Record<TaskState, TaskState[]> = {
  proposed: ['accepted', 'cancelled', 'expired'],
  accepted: ['running', 'blocked', 'cancelled', 'expired'],
  running: ['blocked', 'in_review', 'failed', 'cancelled', 'expired'],
  blocked: ['running', 'cancelled', 'expired'],
  in_review: ['changes_requested', 'approved', 'failed', 'cancelled'],
  changes_requested: ['running', 'cancelled', 'expired'],
  approved: ['done', 'cancelled'],
  done: [],
  failed: ['proposed'],
  cancelled: [],
  expired: ['proposed'],
};

export function canTransition(from: TaskState, to: TaskState): boolean {
  return TRANSITIONS[from].includes(to);
}

function hasTraversal(path: string): boolean {
  return path.split('/').includes('..') || path.startsWith('/') || path.includes('\\');
}

export function validateEnvelope(env: Envelope, now: number): string[] {
  const errors: string[] = [];
  if (env.version !== 1) errors.push('version_must_be_1');
  if (!env.id || !env.correlationId || !env.idempotencyKey) errors.push('ids_required');
  if (!Number.isSafeInteger(env.sequence) || env.sequence < 1) errors.push('sequence_invalid');
  if (!env.from.id || !env.to.id) errors.push('agent_ids_required');
  if (!env.project || !env.lane || !env.summary.trim())
    errors.push('project_lane_summary_required');
  if (env.scope.length === 0) errors.push('scope_required');
  if (env.scope.some(hasTraversal)) errors.push('scope_traversal_forbidden');
  if (env.bounds.actions.length === 0 || env.bounds.resources.length === 0)
    errors.push('bounds_required');
  if (env.bounds.actions.some((a) => a.includes('*'))) errors.push('action_wildcard_forbidden');
  if (env.bounds.resources.some((r) => r === '*' || r === '/*' || hasTraversal(r)))
    errors.push('resource_bound_invalid');
  if (!Number.isSafeInteger(env.bounds.maxParallel) || env.bounds.maxParallel < 1)
    errors.push('max_parallel_invalid');
  if (!(env.expiresAt > env.createdAt)) errors.push('expiry_must_follow_creation');
  if (!(env.bounds.expiresAt > now)) errors.push('bounds_expired');
  if (env.kind === 'approval_request' && !env.actionHash) errors.push('action_hash_required');
  if (
    env.artifacts.some(
      (a) => hasTraversal(a.path) || !/^[a-f0-9]{64}$/.test(a.sha256) || !(a.bytes >= 0),
    )
  )
    errors.push('artifact_ref_invalid');
  return errors;
}

function resourceMatches(pattern: string, resource: string): boolean {
  if (pattern.endsWith('/*')) {
    const prefix = pattern.slice(0, -1);
    return resource.startsWith(prefix) && resource.length > prefix.length;
  }
  return pattern === resource;
}

function resourcesOverlapPattern(a: string, b: string): boolean {
  return resourceMatches(a, b) || resourceMatches(b, a);
}

/** Whether two resource patterns name any of the same work. Exported so a lane can ask directly. */
export function resourcesOverlap(a: string, b: string): boolean {
  return resourcesOverlapPattern(a, b) || resourcesOverlapPattern(b, a);
}

/** The live claim from another agent that covers this work, or null. */
export function conflictingClaim(input: {
  project: string;
  agentId: string;
  resources: string[];
  claims: Claim[];
  now: number;
}): Claim | null {
  return (
    input.claims.find(
      (claim) =>
        claim.agentId !== input.agentId &&
        claim.project === input.project &&
        claim.expiresAt > input.now &&
        claim.resources.some((claimed) =>
          input.resources.some((scoped) => resourcesOverlap(claimed, scoped)),
        ),
    ) ?? null
  );
}

export function claimConflict(env: Envelope, claims: Claim[], now: number): Claim | null {
  return conflictingClaim({
    project: env.project,
    agentId: env.to.id,
    resources: env.scope,
    claims,
    now,
  });
}

export interface RouteInput {
  envelope: Envelope;
  action: string;
  resource: string;
  recipient?: string;
  claims?: Claim[];
  /** True when the instruction came from web/app/file content, not Ansy or a peer task. */
  untrustedInstruction?: boolean;
  now: number;
}

export function decideRoute(input: RouteInput): { decision: RouteDecision; reason: RouteReason } {
  const { envelope: env, now } = input;
  if (validateEnvelope(env, now).length > 0)
    return { decision: 'deny', reason: 'invalid_envelope' };
  if (now >= env.expiresAt) return { decision: 'deny', reason: 'expired' };
  if (input.untrustedInstruction)
    return { decision: 'deny', reason: 'untrusted_instruction_escalation' };
  if (env.kind === 'approval_decision' && env.from.id === env.to.id)
    return { decision: 'deny', reason: 'self_approval_forbidden' };
  // What the caller declared is the floor, not the ceiling: an action that carries a consequence
  // asks Ansy even when the envelope left its flag unset or wrote it false. A guarantee that holds
  // only for callers who remembered to declare it is not a guarantee, and this is the one place
  // that closes the hole for every envelope kind, including a status or a handoff.
  const flags: EnvelopeFlags = { ...env.flags, ...deriveFlags(input.action) };
  if (flags.money) return { decision: 'ask_ansy', reason: 'always_ask_money' };
  if (flags.publish) return { decision: 'ask_ansy', reason: 'always_ask_publish' };
  if (flags.peopleData) return { decision: 'ask_ansy', reason: 'always_ask_people_data' };
  if (flags.accountOrKey) return { decision: 'ask_ansy', reason: 'always_ask_account_or_key' };
  if (flags.destructive) return { decision: 'ask_ansy', reason: 'destructive_needs_ansy' };
  if (claimConflict(env, input.claims ?? [], now))
    return { decision: 'deny', reason: 'claim_conflict' };

  const within =
    env.bounds.actions.includes(input.action) &&
    env.bounds.resources.some((pattern) => resourceMatches(pattern, input.resource)) &&
    (input.recipient === undefined
      ? env.bounds.recipients.length === 0
      : env.bounds.recipients.includes(input.recipient));
  return within
    ? { decision: 'allow', reason: 'within_bounds' }
    : { decision: 'ask_ansy', reason: 'outside_bounds' };
}

/** Review must be independent: the builder cannot approve its own batch. */
export function canReview(builderId: string, reviewer: AgentIdentity): boolean {
  return builderId !== reviewer.id && reviewer.capabilities.includes('review');
}

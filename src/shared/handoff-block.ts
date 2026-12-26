/**
 * The handoff block at the top of a pull request body, projected from an envelope.
 *
 * The block was being written by hand in the merge queue, and three bodies in one night described
 * a tree that was not the one under review: an approval given to one head, printed under another.
 * Handwritten text cannot be checked against anything, so this projects it from the envelope the
 * work was actually done under, and derives the two fields a writer can get wrong by accident:
 * which approvals count, and whether the block may say approved.
 *
 * The rules the block carries, in the order they bind:
 * - a verdict counts only for the hash it names;
 * - a new hash voids every approval, because no approval names it;
 * - an open question blocks approval even when every check is green;
 * - nothing merges until the status says approved for the hash on the head.
 *
 * Pure: no I/O, no clock. The caller passes the head it cut the patch on and the lanes' verdicts.
 */

import type { Envelope, EnvelopeKind } from './agent-protocol.ts';

export const handoffPhases = ['planning', 'implementation', 'audit', 'fix', 'decision'] as const;
export type HandoffPhase = (typeof handoffPhases)[number];

export const handoffStatuses = ['open', 'needs-fix', 'approved', 'blocked'] as const;
export type HandoffStatus = (typeof handoffStatuses)[number];

/** A lane's verdict, and the hash it gave the verdict on. */
export interface HandoffApproval {
  by: string;
  hash: string;
}

export interface HandoffBlock {
  handoff: string;
  task: string;
  phase: HandoffPhase;
  base: string;
  diffHash: string;
  approvals: HandoffApproval[];
  openQuestions: string[];
  status: HandoffStatus;
}

/** What the caller knows that the envelope does not: the head, and what the lanes have said. */
export interface HandoffProjection {
  diffHash: string;
  phase?: HandoffPhase;
  approvals?: HandoffApproval[];
  openQuestions?: string[];
  status?: HandoffStatus;
}

/** The fields the block has had since the queue started writing it, in the order it prints them. */
export const handoffFields = [
  'handoff',
  'task',
  'phase',
  'base',
  'diff_hash',
  'approvals',
  'open_questions',
  'status',
] as const;
export type HandoffField = (typeof handoffFields)[number];
export type HandoffText = Record<HandoffField, string>;

/** The loop phase a kernel message belongs to. A kind the loop has no phase for is still planning. */
const PHASE_OF_KIND: Partial<Record<EnvelopeKind, HandoffPhase>> = {
  task: 'implementation',
  review_request: 'audit',
  review_result: 'audit',
  handoff: 'decision',
  approval_request: 'decision',
  approval_decision: 'decision',
};

export function phaseOf(kind: EnvelopeKind): HandoffPhase {
  return PHASE_OF_KIND[kind] ?? 'planning';
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Whether two hashes name the same commit.
 *
 * A short hash counts when it is at least seven characters and the longer one starts with it: the
 * queue writes full shas, and a seven-character prefix that matches the head is not a stale body.
 * Anything shorter is not evidence of anything and never matches.
 */
export function sameDiffHash(left: string, right: string): boolean {
  const a = left.trim().toLowerCase();
  const b = right.trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 7 && /^[0-9a-f]+$/.test(short) && long.startsWith(short);
}

/** The approvals that name this hash. Every other approval is void, which is the whole point. */
export function approvalsFor(diffHash: string, approvals: HandoffApproval[]): HandoffApproval[] {
  return approvals.filter((approval) => sameDiffHash(approval.hash, diffHash));
}

/**
 * What the block may say.
 *
 * An open question wins over everything: a green run with an unanswered question is not approved.
 * After that the status is approved only when a verdict names this exact hash, and otherwise it is
 * whatever the caller asked for, with `approved` impossible without one.
 */
export function handoffStatus(input: {
  diffHash: string;
  approvals: HandoffApproval[];
  openQuestions: string[];
  requested?: HandoffStatus;
}): HandoffStatus {
  if (input.openQuestions.length > 0) return 'blocked';
  if (input.requested === 'needs-fix' || input.requested === 'blocked') return input.requested;
  if (approvalsFor(input.diffHash, input.approvals).length > 0) return 'approved';
  return 'open';
}

export function handoffBlock(env: Envelope, projection: HandoffProjection): HandoffBlock {
  const diffHash = projection.diffHash.trim();
  if (!diffHash) throw new Error('a handoff block needs the diff hash it was cut on');
  const base = (env.baseCommit ?? '').trim();
  if (!base) throw new Error('a handoff block needs the base commit the patch was cut on');
  const openQuestions = (projection.openQuestions ?? []).map(oneLine).filter(Boolean);
  const approvals = projection.approvals ?? [];
  return {
    handoff: env.id,
    task: oneLine(env.summary),
    phase: projection.phase ?? phaseOf(env.kind),
    base,
    diffHash,
    approvals,
    openQuestions,
    status: handoffStatus({ diffHash, approvals, openQuestions, requested: projection.status }),
  };
}

/** The block as it goes at the top of a body, one field to a line. */
export function renderHandoff(block: HandoffBlock): string {
  const counting = approvalsFor(block.diffHash, block.approvals);
  const voided = block.approvals.length - counting.length;
  const approvals = counting.length
    ? counting.map((approval) => `${oneLine(approval.by)} proved ${approval.hash}`).join('; ')
    : 'none yet';
  return [
    `handoff: ${oneLine(block.handoff)}`,
    `task: ${oneLine(block.task)}`,
    `phase: ${block.phase}`,
    `base: ${block.base}`,
    `diff_hash: ${block.diffHash}`,
    `approvals: ${approvals}${voided > 0 ? ` (${voided} for another hash, void)` : ''}`,
    `open_questions: ${block.openQuestions.length ? block.openQuestions.join('; ') : 'none'}`,
    `status: ${block.status}`,
  ].join('\n');
}

/** The block a body carries, as text, or null when it carries none. */
export function parseHandoff(body: string): HandoffText | null {
  const read = (field: HandoffField) =>
    new RegExp(`^${field}:\\s*(.*)$`, 'im').exec(body)?.[1]?.trim() ?? '';
  const handoff = read('handoff');
  if (!handoff) return null;
  return {
    handoff,
    task: read('task'),
    phase: read('phase'),
    base: read('base'),
    diff_hash: read('diff_hash'),
    approvals: read('approvals'),
    open_questions: read('open_questions'),
    status: read('status'),
  };
}

/**
 * Every field where the body and the projection disagree, named with both values.
 *
 * Compared as text, field by field, because that is what a reader sees. A body written by hand and
 * a block rendered here are the same thing or they are drift, and drift is what this names.
 */
export function handoffDrift(body: string, block: HandoffBlock): string[] {
  const found = parseHandoff(body);
  if (!found) return ['handoff: the body carries no handoff block'];
  const expected = parseHandoff(renderHandoff(block))!;
  const drift: string[] = [];
  for (const field of handoffFields)
    if (found[field] !== expected[field])
      drift.push(
        `${field}: the body says "${found[field]}", the envelope says "${expected[field]}"`,
      );
  return drift;
}

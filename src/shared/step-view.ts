/* Visible steps derived from records Mute already keeps.
 *
 * Activity is the live record and TrustStep is the settled record. This module
 * only translates and groups them; it creates no third execution system and
 * invents no time, evidence, reason, or completion. A failed step is marked
 * for red in the tree. There are no particles and no decorative motion here. */
import type { Activity } from './contracts.ts';
import type { TrustStep } from './trust.ts';

export type VisibleStepStatus = 'queued' | 'running' | 'done' | 'failed';
export type VisibleStepKind = 'model' | 'tool' | 'action' | 'note' | 'reply' | 'work';

export interface VisibleStep {
  id: string;
  turnId: string;
  taskId: string | null;
  seq: number;
  kind: VisibleStepKind;
  title: string;
  status: VisibleStepStatus;
  app: string | null;
  model?: string;
  at?: string;
  durationMs?: number;
  outcome?: string;
  /** Present only when the source record itself carries it. */
  evidence?: string;
  /** Present only when the source record itself carries it. */
  reason?: string;
  /** The one state the tree paints red. */
  failed: boolean;
}

export interface VisibleStepGroup {
  key: string;
  turnId: string;
  taskId: string | null;
  title: string;
  steps: VisibleStep[];
  hidden: number;
  running: number;
  failed: number;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]'],
  [/\b(?:bearer|token|api[_-]?key|password|secret)\s*[:=]?\s*[^\s,;]+/gi, '[secret]'],
  [/\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[secret]'],
  [/\b[A-Fa-f0-9]{32,}\b/g, '[secret]'],
  [/([?&](?:token|key|secret|password|code|signature)=)[^&#\s]+/gi, '$1[secret]'],
];

/** Bound a label before it crosses SSE or reaches a step tree. */
export function redactStepLabel(value: string, maxCharacters = 240): string {
  let text = value.replace(/\s+/g, ' ').trim();
  for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement);
  if (text.length > maxCharacters) text = `${text.slice(0, Math.max(0, maxCharacters - 1))}…`;
  return text;
}

function failedOutcome(outcome: string | undefined): boolean {
  return outcome !== undefined && /\b(fail|failed|failure|error|denied|refused)\b/i.test(outcome);
}

function validTime(value: string | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function activitySteps(activity: Activity): VisibleStep[] {
  const recent = [...(activity.recent ?? [])].sort((a, b) => {
    const at = validTime(a.at) ?? Number.MAX_SAFE_INTEGER;
    const bt = validTime(b.at) ?? Number.MAX_SAFE_INTEGER;
    return at - bt || a.id.localeCompare(b.id);
  });
  const steps: VisibleStep[] = recent.map((event, index) => {
    const failed = failedOutcome(event.outcome);
    const previousAt = index > 0 ? validTime(recent[index - 1]?.at) : validTime(activity.since);
    const at = validTime(event.at);
    return {
      id: event.id,
      turnId: activity.turnId,
      taskId: activity.taskId,
      seq: index + 1,
      kind: 'tool',
      title: redactStepLabel(event.summary),
      status: failed ? 'failed' : 'done',
      app: event.app,
      ...(event.at && at !== null ? { at: event.at } : {}),
      ...(at !== null && previousAt !== null && at >= previousAt
        ? { durationMs: at - previousAt }
        : {}),
      ...(event.outcome ? { outcome: redactStepLabel(event.outcome) } : {}),
      ...(failed && event.outcome ? { reason: redactStepLabel(event.outcome) } : {}),
      failed,
    };
  });

  const currentTitle = activity.step ?? activity.tool ?? activity.title;
  if (currentTitle) {
    steps.push({
      id: `${activity.turnId}:current`,
      turnId: activity.turnId,
      taskId: activity.taskId,
      seq: steps.length + 1,
      kind: activity.doing === 'tool' ? 'tool' : activity.doing === 'model' ? 'model' : 'work',
      title: redactStepLabel(currentTitle),
      status: activity.doing === 'queued' ? 'queued' : 'running',
      app: activity.app,
      ...(activity.model ? { model: activity.model } : {}),
      at: activity.since,
      failed: false,
    });
  }
  return steps;
}

function trustSteps(turnId: string, taskId: string | null, source: TrustStep[]): VisibleStep[] {
  return source.map((step, index) => {
    const failed = step.failed === true;
    const detail = step.detail ? redactStepLabel(step.detail) : undefined;
    return {
      id: `${turnId}:trust:${index + 1}`,
      turnId,
      taskId,
      seq: index + 1,
      kind: step.kind,
      title: redactStepLabel(step.title),
      status: failed ? 'failed' : 'done',
      app: null,
      ...(validTime(step.at) !== null ? { at: step.at } : {}),
      ...(detail ? { outcome: detail } : {}),
      ...(failed && detail ? { reason: detail } : {}),
      failed,
    };
  });
}

/**
 * Derive the display for live activity, optionally replacing a turn's live
 * rows with its settled TrustStep rows when the caller has them. Trust rows
 * win for that turn because Activity.recent contains completed tool events
 * only and cannot represent every failure.
 */
export function deriveVisibleSteps(
  activity: Activity[],
  settled: Record<string, TrustStep[]> = {},
): VisibleStep[] {
  const seen = new Set<string>();
  const steps: VisibleStep[] = [];
  for (const item of activity) {
    seen.add(item.turnId);
    const trust = settled[item.turnId];
    steps.push(...(trust ? trustSteps(item.turnId, item.taskId, trust) : activitySteps(item)));
  }
  for (const [turnId, trust] of Object.entries(settled)) {
    if (!seen.has(turnId)) steps.push(...trustSteps(turnId, null, trust));
  }
  return steps;
}

/** Group many tasks without letting one task flood the page. */
export function groupVisibleSteps(
  activity: Activity[],
  steps: VisibleStep[],
  capPerGroup = 12,
): VisibleStepGroup[] {
  if (!Number.isInteger(capPerGroup) || capPerGroup < 1)
    throw new Error('capPerGroup must be a positive integer.');
  const titles = new Map(activity.map((item) => [item.turnId, item.title ?? item.step ?? 'Work']));
  const groups = new Map<string, VisibleStep[]>();
  for (const step of steps) {
    const key = step.taskId ?? step.turnId;
    groups.set(key, [...(groups.get(key) ?? []), step]);
  }
  return [...groups.entries()].map(([key, all]) => {
    const ordered = [...all].sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id));
    const visible = ordered.slice(-capPerGroup);
    return {
      key,
      turnId: ordered[0]!.turnId,
      taskId: ordered[0]!.taskId,
      title: redactStepLabel(titles.get(ordered[0]!.turnId) ?? 'Work'),
      steps: visible,
      hidden: ordered.length - visible.length,
      running: ordered.filter((step) => step.status === 'running').length,
      failed: ordered.filter((step) => step.failed).length,
    };
  });
}

/** Incremental cursor for one turn; stale or duplicate rows stay out. */
export function visibleStepsSince(steps: VisibleStep[], turnId: string, afterSeq: number) {
  if (!Number.isInteger(afterSeq) || afterSeq < 0)
    throw new Error('afterSeq must be a non-negative integer.');
  return steps
    .filter((step) => step.turnId === turnId && step.seq > afterSeq)
    .sort((a, b) => a.seq - b.seq);
}

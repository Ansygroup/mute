import type { WorkspaceCommand } from './contracts.ts';
import type { TurnUsage } from './turn-usage.ts';

export type TrustSource = 'chat' | 'task' | 'started' | 'schedule' | 'event' | 'check' | 'resume';

export interface TrustOutside {
  kind: 'email' | 'memory' | 'style' | 'ideas' | 'other';
  costUsd: number;
}

export type TrustBecause =
  | { kind: 'message'; text: string; whole?: true }
  | { kind: 'schedule' | 'standing' | 'rule'; text: string }
  | { kind: 'approved' }
  | { kind: 'scheduleApproval' };

export interface TrustAction {
  label: string;
  target?: string;
  because?: TrustBecause;
  read?: true;
}

export const trustStepPage = 200;

export interface TrustStep {
  at: string;
  kind: 'model' | 'action' | 'tool' | 'note' | 'reply';
  title: string;
  detail?: string;
  because?: TrustBecause;
  costUsd?: number;
  helper?: true;
  failed?: true;
  command?: Pick<WorkspaceCommand, 'id' | 'command' | 'state' | 'exitCode'> & { output?: string };
}

export function actionText(action: Pick<TrustAction, 'label' | 'target'>) {
  return action.target ? `${action.label} · ${action.target}` : action.label;
}

export function becauseText(reason: TrustBecause) {
  if (reason.kind === 'approved') return 'You approved it';
  if (reason.kind === 'scheduleApproval') return 'You approved this schedule';
  if (reason.kind === 'message' && reason.whole) return 'You asked for it';
  const quote = `“${reason.text}”`;
  if (reason.kind === 'message') return `You said ${quote}`;
  if (reason.kind === 'schedule') return `Your schedule says ${quote}`;
  if (reason.kind === 'standing') return `Your standing instruction says ${quote}`;
  return `Your rule says ${quote}`;
}

export interface TrustModel {
  provider: string | null;
  model: string | null;
  billing: 'api' | 'plan';
}

export interface TrustEntry {
  id: string;
  messageId: string | null;
  at: string;
  title: string;
  source: TrustSource;
  channel: string;
  error: string | null;
  /*
   * What became of the turn's ending when it was not a delivery: an answer dropped because the turn
   * stopped, or a background run that ended without sending anything. The words are never carried,
   * only the fact, so a reader can tell a turn that did nothing from one that did something nobody
   * saw.
   */
  note?: string;
  costUsd: number | null;
  models: TrustModel[];
  pricing?: 'plan' | 'unpriced';
  actions: TrustAction[];
  turnUsage?: TurnUsage;
  contextBudget?: TrustContextBudget;
}

export interface TrustContextBudget {
  budget: number;
  before: number;
  after: number;
  kept: string[];
  dropped: string[];
  fits: boolean;
}

export interface TrustPage {
  entries: TrustEntry[];
  next: { at: string; id: string } | null;
}

export interface TrustView extends TrustPage {
  week: { things: number; actions: number; spentUsd: number; planUsd: number };
  month: {
    start: string;
    days: number;
    elapsedDays: number;
    spentUsd: number;
    forecastUsd: number;
    planUsd: number;
    daily: number[];
    unpriced: boolean;
    planUsage: boolean;
    backgroundUsd: number;
    outside: TrustOutside[];
  };
  limit: { monthlyUsd: number; reached: boolean } | null;
  taskUsd: number | null;
  /** The current stretch of chat work against the ceiling that stops new work in it. */
  session?: { calls: number; maxCalls: number; minutes: number; maxMinutes: number };
  preparation?: { monthlyUsd: number; spentUsd: number; reservedUsd?: number; reached: boolean };
}

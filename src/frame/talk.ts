/* The conversation, as the frame reads it.

   The frame's own talk page renders what the seam already holds: the messages the
   thread has, the text still arriving for the turn in flight, and the approval that
   is waiting for an answer. This file decides what a row is and what is worth
   drawing, and nothing here touches the DOM, so the decisions can be read without a
   browser and tested without a server. */

import { turnInFlight } from './turn';

export type TalkApproval = {
  id: string;
  /** What is asking: an app's name, or the word the server sent. */
  label: string;
  question: string;
  /** What the yes touches, one line each. */
  touches: string[];
};

export type TalkSteps = {
  title: string;
  count?: string;
  steps: Array<{ text: string; state: 'done' | 'now' | 'next' }>;
};

export type TalkRow = {
  id: string;
  from: 'you' | 'mute';
  text: string;
  approval?: TalkApproval;
};

type Raw = Record<string, unknown>;

function asRaw(value: unknown): Raw | null {
  return value && typeof value === 'object' ? (value as Raw) : null;
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The text a message is shown with: what the owner said, or what Mute answered. */
function shownText(row: Raw): string {
  return (string(row.displayText) || string(row.text)).trim();
}

/** An approval is only worth drawing while it is waiting for an answer. */
function approvalOf(row: Raw): TalkApproval | undefined {
  const approval = asRaw(row.approval);
  if (!approval || string(approval.state) !== 'pending') return undefined;
  const id = string(approval.id);
  const question = string(approval.cardQuestion) || string(approval.title);
  if (!id || !question) return undefined;
  const fields = Array.isArray(approval.fields) ? approval.fields : [];
  const touches = fields.flatMap((field) => {
    const named = asRaw(field);
    if (!named) return [];
    const label = string(named.label);
    const value = string(named.value);
    return label && value ? [`${label}: ${value}`] : [];
  });
  return {
    id,
    label: string(approval.app) || 'Approval',
    question,
    touches: touches.length ? touches : [string(approval.title) || question],
  };
}

/**
 * The conversation in the order it happened, with the turn in flight last.
 *
 * A message with no text is not a row: a card, an attachment or a screenshot with no
 * words is drawn by the page that owns it, not as an empty bubble here. Text still
 * streaming for a turn is one row per stream, replaced when the finished message lands
 * and the stream closes.
 */
export function talkRows(messages: unknown[], streams: Record<string, string> = {}): TalkRow[] {
  const rows: TalkRow[] = [];
  for (const value of messages) {
    const row = asRaw(value);
    if (!row) continue;
    const role = string(row.role);
    if (role !== 'user' && role !== 'assistant') continue;
    const text = shownText(row);
    const approval = role === 'assistant' ? approvalOf(row) : undefined;
    if (!text && !approval) continue;
    rows.push({
      id: string(row.id) || `row-${rows.length}`,
      from: role === 'user' ? 'you' : 'mute',
      text,
      ...(approval ? { approval } : {}),
    });
  }
  for (const [streamId, text] of Object.entries(streams)) {
    const heard = text.trim();
    if (!heard) continue;
    rows.push({ id: `stream:${streamId}`, from: 'mute', text: heard });
  }
  return rows;
}

/** Nothing has been said yet, and nothing is arriving. */
export function talkEmpty(rows: TalkRow[]): boolean {
  return rows.length === 0;
}

/** The work being done right now, as the frame's Steps primitive draws it.
 *
 * Only a turn that is being worked on has steps: a finished turn's steps belong to the
 * message it produced, and a turn waiting on the owner is waiting, not working. The
 * activity rows are the seam's, keyed by turn, and each carries the line Mute would say
 * now and the ones it has already done.
 */
export function talkSteps(turns: unknown, activity: unknown): TalkSteps | null {
  const turn = turnInFlight(turns);
  if (!turn) return null;
  const items = (Array.isArray(activity) ? activity : [])
    .map(asRaw)
    .filter((item): item is Raw => Boolean(item) && string(item?.turnId) === turn.id);
  const current =
    items.find((item) => string(item.doing) === 'model' || string(item.doing) === 'tool') ??
    items[0];
  if (!current) return null;
  // The activity query aggregates these newest-first, and a step list reads oldest-first: the
  // lines above the current one are the ones it has already done, in the order it did them.
  const recent = Array.isArray(current.recent) ? [...current.recent].reverse() : [];
  const done = recent.flatMap((value) => {
    const step = asRaw(value);
    const summary = string(step?.summary).trim();
    return summary ? [summary] : [];
  });
  const line = string(current.step).trim() || string(current.title).trim() || 'Working on it';
  const steps: TalkSteps['steps'] = [
    ...done.map((text) => ({ text, state: 'done' as const })),
    { text: line, state: 'now' as const },
  ];
  return {
    title: string(current.title).trim() || 'Working on it',
    ...(done.length ? { count: `${done.length + 1} steps` } : {}),
    steps,
  };
}

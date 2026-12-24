/* The conversation, as the frame reads it.

   The frame's own talk page renders what the seam already holds: the messages the
   thread has, the text still arriving for the turn in flight, the approval that is
   waiting for an answer, and the choice a card is offering. This file decides what a
   row is and what is worth drawing, and nothing here touches the DOM, so the decisions
   can be read without a browser and tested without a server. */

import { turnInFlight } from './turn';

export type TalkApprovalState =
  'pending' | 'working' | 'done' | 'declined' | 'expired' | 'uncertain';

export type TalkApproval = {
  id: string;
  /** Where the gate is: only pending is still asking, and every state is drawn. */
  state: TalkApprovalState;
  /** What is asking: an app's name, or the word the server sent. */
  label: string;
  question: string;
  /** What the yes touches, one line each. */
  touches: string[];
  /** The server's own words when the action failed or its outcome is unknown. */
  failure?: string;
};

export type TalkChoiceOption = { id: string; label: string; detail?: string };

export type TalkChoice = {
  /** The interaction the answer goes back through; empty when the card has none. */
  interactionId: string;
  multiple: boolean;
  /** Open is still asking, answered shows what was chosen, closed asks nothing. */
  state: 'open' | 'answered' | 'closed';
  options: TalkChoiceOption[];
  chosen: string[];
};

export type TalkSteps = {
  title: string;
  count?: string;
  steps: Array<{ text: string; state: 'done' | 'now' | 'next'; at?: string }>;
};

export type TalkRow = {
  id: string;
  from: 'you' | 'mute';
  text: string;
  approval?: TalkApproval;
  choice?: TalkChoice;
};

type Raw = Record<string, unknown>;

const APPROVAL_STATES: TalkApprovalState[] = [
  'pending',
  'working',
  'done',
  'declined',
  'expired',
  'uncertain',
];

/** The time a step happened, as a person reads it. A row with no time gets no time: the list
    shows what it was given rather than inventing a clock. */
function clock(value: string): string {
  if (!value) return '';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function asRaw(value: unknown): Raw | null {
  return value && typeof value === 'object' ? (value as Raw) : null;
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/** The text a message is shown with: what the owner said, or what Mute answered. */
function shownText(row: Raw): string {
  return (string(row.displayText) || string(row.text)).trim();
}

/**
 * The approval a message is asking, in every state it can be in.
 *
 * A settled approval is still drawn: the question and what it touched are the record of
 * what was asked, and a card that disappears the moment it is answered takes the record
 * with it. Only `pending` is still a gate.
 */
function approvalOf(row: Raw): TalkApproval | undefined {
  const approval = asRaw(row.approval);
  if (!approval) return undefined;
  const id = string(approval.id);
  const question = string(approval.cardQuestion) || string(approval.title);
  if (!id || !question) return undefined;
  const named = string(approval.state) as TalkApprovalState;
  const state = APPROVAL_STATES.includes(named) ? named : 'expired';
  const fields = Array.isArray(approval.fields) ? approval.fields : [];
  const touches = fields.flatMap((field) => {
    const value = asRaw(field);
    if (!value) return [];
    const label = string(value.label);
    const shown = string(value.value);
    return label && shown ? [`${label}: ${shown}`] : [];
  });
  const failure = string(approval.failure).trim();
  return {
    id,
    state,
    label: string(approval.app) || 'Approval',
    question,
    touches: touches.length ? touches : [string(approval.title) || question],
    ...(failure ? { failure } : {}),
  };
}

/**
 * The choice a message is offering, or the one it offered and what was chosen.
 *
 * The options are the message's own; the interaction carries the id an answer goes back
 * through and whether the card is still open. An answered card keeps its options so the
 * answer can be read next to them, and a card the server closed says so rather than
 * vanishing.
 */
function choiceOf(row: Raw): TalkChoice | undefined {
  const choices = asRaw(row.answerChoices);
  const offered = choices && Array.isArray(choices.options) ? choices.options : [];
  const options = offered.flatMap((value) => {
    const option = asRaw(value);
    const id = string(option?.id);
    const label = string(option?.label).trim();
    if (!id || !label) return [];
    const detail = string(option?.description).trim();
    return [{ id, label, ...(detail ? { detail } : {}) }];
  });
  if (!options.length) return undefined;
  const interaction = asRaw(row.interaction);
  const status = string(interaction?.status);
  const answered = strings(asRaw(row.choiceAnswer)?.choiceIds);
  const selected = strings(interaction?.selectedOptionIds);
  const known = new Set(options.map((option) => option.id));
  const chosen = (answered.length ? answered : selected).filter((id) => known.has(id));
  const closed = status === 'expired' || status === 'superseded' || status === 'cancelled';
  const state: TalkChoice['state'] = chosen.length
    ? 'answered'
    : closed
      ? 'closed'
      : status === 'open' || row.answerChoicesPending === true
        ? 'open'
        : 'closed';
  return {
    interactionId: string(interaction?.id),
    multiple: choices?.multiple === true,
    state,
    options,
    chosen,
  };
}

/**
 * The conversation in the order it happened, with the turn in flight last.
 *
 * A message with no text is still a row when it carries a card: an approval or a choice
 * with no words around it is the whole of what the message says, and dropping it is how
 * a card ends up rendering nothing. Text still streaming for a turn is one row per
 * stream, replaced when the finished message lands and the stream closes.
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
    const choice = role === 'assistant' ? choiceOf(row) : undefined;
    if (!text && !approval && !choice) continue;
    rows.push({
      id: string(row.id) || `row-${rows.length}`,
      from: role === 'user' ? 'you' : 'mute',
      text,
      ...(approval ? { approval } : {}),
      ...(choice ? { choice } : {}),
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
    if (!summary) return [];
    const at = clock(string(step?.at));
    return [{ text: summary, at }];
  });
  const line = string(current.step).trim() || string(current.title).trim() || 'Working on it';
  const now = clock(string(current.quietSince));
  const steps: TalkSteps['steps'] = [
    ...done.map((step) => ({
      text: step.text,
      state: 'done' as const,
      ...(step.at ? { at: step.at } : {}),
    })),
    {
      text: line,
      state: 'now' as const,
      // The time the current step began is the last time the turn did anything, which is the
      // row's quietSince; the turn's own start would put every step at the same minute.
      ...(now ? { at: now } : {}),
    },
  ];
  return {
    title: string(current.title).trim() || 'Working on it',
    ...(done.length ? { count: `${done.length + 1} steps` } : {}),
    steps,
  };
}

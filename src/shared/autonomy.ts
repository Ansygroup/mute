/**
 * What Mute may do with nobody watching.
 *
 * One map, one axis: every tool the registry declares is either `unattended` (it may run on an
 * initiative or a desk turn with no owner present), `owner` (it stops and asks), or `never` (it is
 * refused outright on an initiative path, approval or not). Anything the map does not name is the
 * owner's to approve, so a tool added later is closed until somebody classifies it - which is what
 * `tests/autonomy.test.ts` enforces against the real registry.
 *
 * The list is closed on purpose. A watcher, a prompt or a model cannot promote a tool into
 * unattended use; only an edit here can. Design: docs section 6, tickets A1 and A4.
 */
import { commandApprovalAction } from './command-approval.ts';

export type Autonomy = 'unattended' | 'owner' | 'never';

/**
 * The classification of every tool in the registry.
 *
 * The unattended half is what the design allows without a person: reading what is already
 * connected, reading the public web, writing inside the execution workspace, preparing a draft
 * that is not sent, and updating Mute's own memory, tasks and project memory. Everything that
 * reaches another person, moves money, publishes, deletes owner data, changes a credential or
 * cannot be checked afterwards is `owner`; `pay` and `sign_in` are `never`, because no initiative
 * path may raise them at all.
 */
const classifications: Readonly<Record<string, Autonomy>> = {
  // Reads: connected sources, the public web, the repository, Mute's own catalogs.
  flights: 'unattended',
  site_read: 'unattended',
  skills: 'unattended',
  read_source: 'unattended',
  apps: 'unattended',
  workspace_read: 'unattended',
  // Mute's own record and the work it does inside the execution workspace.
  memory: 'unattended',
  task: 'unattended',
  projects: 'unattended',
  proactive_issue: 'unattended',
  delegate: 'unattended',
  // A plan runs subagents that write only inside the workspace, like one delegate call: the
  // isolation is the worker's own directory and the tools it is not given, not a person watching.
  parts: 'unattended',
  // Exported and registered by the code path, not in toolDefinitions today; classified so it
  // Cannot arrive unclassified when it is.
  delegate_land: 'owner',
  create_audio: 'unattended',
  // Anything a third party sees, or that a person receives.
  send_message: 'owner',
  share_file: 'owner',
  react_to_message: 'owner',
  ask_user: 'owner',
  // Owner data outside the workspace, account state, and the desktop hand.
  files: 'owner',
  manage_apps: 'owner',
  mute: 'owner',
  computer: 'owner',
  // The private browser holds the owner's signed-in sessions, so a turn with nobody in it may read
  // a page but may not touch one. browserReadSteps names the steps that only read.
  browser: 'owner',
  browser_run: 'owner',
  // The desktop hand. Seeing the screen is reading.
  // Anything that moves the pointer, types, draws on the overlay or ends a session is not.
  desktop_observe: 'unattended',
  session_status: 'unattended',
  desktop_act: 'owner',
  overlay_annotate: 'owner',
  session_resume: 'owner',
  session_stop: 'owner',
  // The two that no unattended path may raise at all.
  pay: 'never',
  sign_in: 'never',
};

/*
 * What a browser step may do with nobody watching: open a page and look at it. Every step that
 * acts on a control, types, runs a script, downloads or hands the browser to the owner is the
 * owner's, because the browser carries the owner's signed-in sessions and a page decides what a
 * click does. browser_run has no such mode: a script's effect is not in its arguments.
 */
const browserReadSteps = new Set([
  'open',
  'snapshot',
  'screenshot',
  'tab_list',
  'tab_switch',
  'wait',
  'scroll',
  'back',
  'forward',
  'reload',
  'hover',
]);

/** The tools that may run unattended when the call itself only reads. */
const unattendedReads = new Set(['browser']);

/** Whether this call only reads, read from the arguments the call names. */
export function readsOnly(tool: string, params: unknown): boolean {
  if (!unattendedReads.has(tool)) return false;
  const action = (params as { action?: unknown } | undefined)?.action;
  return typeof action === 'string' && browserReadSteps.has(action);
}

/** Whether the map names this tool itself, rather than falling back to the default. */
export function isClassified(tool: string): boolean {
  return Object.hasOwn(classifications, tool);
}

/** What this tool is allowed to do with nobody watching. Unknown names are the owner's. */
export function classificationOf(tool: string): Autonomy {
  return classifications[tool] ?? 'owner';
}

/** Whether a turn with no owner present may run this tool without asking. */
export function mayRunUnattended(tool: string): boolean {
  return classificationOf(tool) === 'unattended';
}

/*
 * The approval a turn carries: what the owner said yes to, and what it was said about.
 * An approval is spent once, so a second call cannot ride on the first one's yes.
 */
export interface Approval {
  /* The row that granted it, so a retry of the same action reuses the same idempotency key. */
  id?: string;
  action: string;
  target: string;
  expiresAt: number;
  used: boolean;
}

/*
 * The three kinds of turn, named so the rule can be read and tested one kind at a time.
 * interactive: the owner is in it, asking. owner-scheduled: a schedule he set started it.
 * initiative: nothing of his started it, so it may only do what needs no one.
 */
export type TurnKind = 'interactive' | 'owner-scheduled' | 'initiative';

export interface ToolCallRequest {
  tool: string;
  turnKind: TurnKind;
  /** What this call acts on, so a yes cannot move to another target. */
  target: string;
  /** The approval this turn carries, when one was given. */
  approval?: Approval | undefined;
  /** Whether this call only reads, for a tool that reads unattended but acts only for the owner. */
  read?: boolean;
  /**
   * Whether this call cannot be undone, from the risk floor in `src/server/gates.ts`. Only `false`
   * is a claim somebody made: a caller that says nothing has not declared the call reversible, and
   * a turn with nobody in it treats it the way it treats one that cannot be taken back.
   */
  irreversible?: boolean;
  /**
   * Whether nobody could judge this call: nothing in it said what it would do, from the risk floor
   * in `src/server/gates.ts`. It is not the same fact as `irreversible`, and the owner is not the
   * one who can settle it - a yes would tell them no more than the call did.
   */
  unjudgeable?: boolean;
  /**
   * Whether this turn can put a question to the owner at all. A schedule cannot: nobody is in
   * front of it, so it refuses and the route stays ask_user, which is a new turn when they answer.
   * A task the owner started can: he was in a live session when he started it, so the card is
   * raised and waits for him.
   */
  asks?: boolean;
  /** Clock for the expiry check, so a test can move time without waiting. */
  now?: number;
}

export type ToolCallDecision = { allow: true } | { allow: false; reason: string };

const no = (reason: string): ToolCallDecision => ({ allow: false, reason });

/*
 * The one decision every tool call passes through, shared by the desk and the initiative.
 * A turn with nobody in it runs only what reads or writes inside its own scope; anything that
 * reaches outside needs an approval for this action and this target, unspent and unexpired.
 */
export function decideToolCall(request: ToolCallRequest): ToolCallDecision {
  const classification = classificationOf(request.tool);
  if (classification === 'unattended') return { allow: true };
  if (request.read === true && unattendedReads.has(request.tool)) return { allow: true };
  /*
   * A tool that is never run unattended is not run because the owner set the work up either.
   * A scheduled turn carries his intention, not his presence: measured 2026-12-26, a scheduled
   * turn reached pay past this function with no card, and only pay's own argument check stopped
   * it. This refuses more and allows nothing more, and interactive turns are untouched - the
   * owner is there, and pay and sign_in are why those tools exist.
   */
  if (classification === 'never' && request.turnKind === 'owner-scheduled')
    return no(`"${request.tool}" needs the owner present and will not run unattended.`);
  // The owner is behind an interactive turn, so nothing else has to ask on his behalf.
  if (request.turnKind === 'interactive') return { allow: true };
  if (classification === 'never')
    return no(`"${request.tool}" is never run by an initiative turn, approval or not.`);
  /*
   * A schedule carries the owner's intention, not his presence. #1589 refused the two `never`
   * tools here because a scheduled turn reached pay with no card; the same argument holds for
   * every call that cannot be undone. So an owner-scheduled turn runs a call the risk floor
   * declared reversible on the schedule's word, and everything else falls through to the approval
   * check below: an approval the owner already gave for this action and this target lets it run,
   * and a turn that can ask raises the card instead of refusing.
   */
  if (request.turnKind === 'owner-scheduled') {
    /*
     * A call nobody could judge is refused, not put to the owner: the card would name a call that
     * says nothing about what it does, and the tool refuses the same call on its own. Asking would
     * be a question with no useful answer, which is the thing the gate exists to avoid.
     */
    if (request.unjudgeable === true)
      return no(
        `"${request.tool}" could not be judged - nothing in the call said what it would act on - so it did not run and nobody was asked. Name what it should act on and try again.`,
      );
    if (request.irreversible === false) return { allow: true };
  }
  /*
   * ask_user reaches the owner, which is the opposite direction from reaching outside the turn:
   * it is how a turn with nobody in it gets the owner back, and the question waits for them. A
   * task that cannot ask anything is a task that can only do work with no decisions in it.
   *
   * It is allowed here and nothing else is. The call carries no payload that acts: it takes a
   * question and optional choices, raises them, and pauses. The answer arrives as a new turn, so
   * nothing proceeds on an assumed reply, and no approval is spent by asking.
   */
  if (request.tool === 'ask_user') return { allow: true };
  const approval = request.approval;
  if (!approval) {
    /*
     * The sentence narrows with the rule. A task the owner started can ask, so the card is up and
     * this call is waiting on him; a schedule cannot, and the route it names is ask_user, which is
     * a new interactive turn when he answers.
     */
    if (request.turnKind === 'owner-scheduled')
      return no(
        request.asks === true
          ? `"${request.tool}" cannot be undone, so this task asked the owner before running it. Nothing ran; call it again after they answer.`
          : `"${request.tool}" cannot be undone and nobody is in this turn. A schedule runs it only with an approval the owner already gave for this action and this target.`,
      );
    return no(
      `"${request.tool}" reaches outside the turn. Nobody is in this turn and it carries no approval.`,
    );
  }
  if (approval.action !== request.tool)
    return no(`The approval was for "${approval.action}", not "${request.tool}".`);
  if (approval.target !== request.target)
    return no(`The approval was for "${approval.target}", not "${request.target}".`);
  if (!request.target)
    return no(`"${request.tool}" names no target, so no approval can bind to what it would do.`);
  if (approval.used) return no(`The approval for "${request.tool}" was already spent.`);
  if ((request.now ?? Date.now()) >= approval.expiresAt)
    return no(`The approval for "${request.tool}" expired.`);
  approval.used = true;
  return { allow: true };
}

/*
 * What a call acts on, read from the arguments the call itself names. A call whose arguments
 * name nothing this can see has no target, and an approval cannot bind to it.
 */
const targetKeys = ['to', 'recipient', 'url', 'path', 'file', 'target', 'id', 'name'] as const;

export function targetOf(params: unknown): string {
  if (!params || typeof params !== 'object') return '';
  const record = params as Record<string, unknown>;
  for (const key of targetKeys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return `${key}=${value}`;
  }
  return '';
}

export interface ApprovalCard {
  tool: string;
  target: string;
  expiresAt: number;
  timeZone?: string;
  /** The owner's own sentence that started this work, quoted rather than summarised. */
  quote?: string;
  /** What the call would carry, so the yes is given to the payload and not to the tool's name. */
  payload?: string;
  /** True when the call cannot be undone, so the card says so and only then. */
  irreversible?: boolean;
}

/*
 * The arguments that say what a call would do, for the card.
 *
 * The store binds a yes to the arguments' digest, and a digest is not something the owner can read:
 * a card that named only the tool and the target asked him to approve the word "send_message"
 * without the message. These are the fields that carry the content of an action, most specific
 * first; the first one present is shown, on one line, cut at a word the way a quoted sentence is.
 */
const payloadKeys = [
  'text',
  'body',
  'message',
  'content',
  'command',
  'path',
  'url',
  'title',
  'query',
] as const;

export function cardPayload(args: Record<string, unknown> | undefined): string | undefined {
  return findPayload(args, 0);
}

/*
 * The same search inside a nested step: a desktop act carries the words it types under its one
 * action key, `{action:{type:{ref,text}}}`, so a card that only looked at the top level would say
 * "type on your screen" without saying what.
 */
function findPayload(value: unknown, depth: number): string | undefined {
  if (!value || typeof value !== 'object' || depth > 3) return undefined;
  const record = value as Record<string, unknown>;
  for (const key of payloadKeys) {
    const found = record[key];
    if (typeof found === 'string' && found.trim()) return `${key}: ${clip(found)}`;
  }
  for (const child of Object.values(record)) {
    if (child && typeof child === 'object' && !Array.isArray(child)) {
      const found = findPayload(child, depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

/*
 * What the owner reads on the card. He answers from this alone, so it says the tool, what it would
 * act on, what it would carry, and when the offer ends, in words. No ids: an id he cannot judge is
 * not a question.
 */
export function approvalCardText(card: ApprovalCard): string {
  const until = new Intl.DateTimeFormat('en-GB', {
    timeZone: card.timeZone ?? 'UTC',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(card.expiresAt));
  const asked = card.quote ? ` You asked: "${clip(card.quote)}" Is this inside that?` : '';
  const payload = card.payload ? ` It would carry ${card.payload}.` : '';
  // Said once, on the cards that earn it: a warning on every card is decoration, and decoration is
  // what people learn to click through.
  const undone = card.irreversible ? ' This cannot be undone.' : '';
  /*
   * A command is named by its line, not by the tool that runs it. The owner is approving a command
   * line, and the tool's name is Mute's own vocabulary, not his: a card that says it is asking to
   * use a tool has asked him to approve a word. The line is the whole of what he is deciding on, so
   * it is quoted here rather than left to the payload sentence, which clips what it shows.
   */
  if (card.tool === commandApprovalAction) {
    const command = card.target.trim();
    return `Mute wants to run this command: ${command}${undone}${asked} It can do that until ${until}. If you refuse, nothing runs.`;
  }
  return `Mute wants to use ${card.tool} on ${card.target}.${payload}${undone}${asked} It can do that until ${until}. If you refuse, nothing runs.`;
}

/*
 * A quoted sentence, cut at a word and marked where it was cut. A card that shows the whole of a long
 * message makes the owner read it to find the part that matters, and one that paraphrases is a
 * summary he has to check against the original.
 */
function clip(text: string, limit = 180): string {
  const sentence = text.trim().replace(/\s+/g, ' ');
  if (sentence.length <= limit) return sentence;
  const cut = sentence.slice(0, limit);
  const space = cut.lastIndexOf(' ');
  return `${space > 40 ? cut.slice(0, space) : cut}...`;
}

/*
 * The store a turn asks for an approval. The runtime holds the port; the server implements it.
 * Kept as an interface here so the decision and the asking can be read and tested together.
 */
export interface ApprovalPort {
  grant(request: { action: string; target: string; args: Record<string, unknown> }): Promise<{
    id: string;
    action: string;
    target: string;
    expiresAt: number;
    used: boolean;
  } | null>;
  raise(request: {
    action: string;
    target: string;
    args: Record<string, unknown>;
    reason: string;
    /** The turn that asked, so the card can quote the sentence that started this work. */
    turnId?: string;
  }): Promise<boolean>;
  /**
   * Whether an answer is already waiting for this call, asked without spending it. A step that
   * peeked by granting would burn the owner's yes on a batch that then had to wait anyway.
   */
  outstanding(request: {
    action: string;
    target: string;
    args: Record<string, unknown>;
  }): Promise<boolean>;
}

/*
 * What an initiative turn carries into the gate for one call: a granted approval, or a card just
 * raised so the owner can answer. Interactive and owner-scheduled turns ask nothing, and a tool
 * that no approval can buy raises nothing.
 */
export async function approvalFor(
  port: ApprovalPort,
  request: {
    tool: string;
    turnKind: TurnKind;
    target: string;
    args: Record<string, unknown>;
    now?: number;
    turnId?: string;
    /** Whether this turn can put the question to the owner at all; see `ToolCallRequest.asks`. */
    asks?: boolean;
    /** Whether the risk floor says this call cannot be undone; see `ToolCallRequest.irreversible`. */
    irreversible?: boolean;
    /** Whether nobody could judge this call; see `ToolCallRequest.unjudgeable`. */
    unjudgeable?: boolean;
  },
): Promise<{ approval?: Approval; raised?: boolean }> {
  /*
   * Nobody is behind an initiative turn, so a card there is a question with no one to answer it:
   * the turn would park and the thread would never drain. It refuses in the gate's own words
   * instead, and the route stays ask_user.
   */
  if (request.turnKind === 'initiative' && request.asks !== true) return {};
  if (request.turnKind !== 'initiative') {
    /*
     * A task the owner started can ask, so the card is raised and waits for him. A schedule
     * cannot: it refuses in the gate's own words and nothing is raised, because a card nobody is
     * in front of is a question answered hours later about work that has moved on.
     */
    if (request.turnKind !== 'owner-scheduled') return {};
    if (request.asks !== true) return {};
    if (request.unjudgeable === true) return {};
    if (request.irreversible === false) return {};
  }
  const classification = classificationOf(request.tool);
  if (classification === 'unattended') return {};
  if (classification === 'never') return {};
  /*
   * ask_user is the question itself, so a card about it would be a second question the owner
   * cannot answer: it names no target, and the yes it asks for would be a yes to asking. The gate
   * lets the call through and the turn pauses on it; nothing is granted, spent or carried.
   */
  if (request.tool === 'ask_user') return {};
  const granted = await port.grant({
    action: request.tool,
    target: request.target,
    args: request.args,
  });
  if (granted)
    return {
      approval: {
        id: granted.id,
        action: granted.action,
        target: granted.target,
        expiresAt: granted.expiresAt,
        used: granted.used,
      },
    };
  const placed = await port.raise({
    action: request.tool,
    target: request.target,
    args: request.args,
    reason:
      request.turnKind === 'owner-scheduled'
        ? `"${request.tool}" cannot be undone, and the task the owner started is waiting on his yes.`
        : `"${request.tool}" reaches outside the turn and nothing of the owner's started it.`,
    ...(request.turnId ? { turnId: request.turnId } : {}),
  });
  /*
   * `raised` is what lets the runtime tell a call that has a question in front of it from one no
   * answer could ever let run: a turn that can ask pauses on it, and a turn that cannot keeps the
   * refusal as the record. It is the port's answer, not this function's intent - a port that could
   * not place the card returns false, and a turn must not park on a card that does not exist.
   */
  return placed ? { raised: true } : {};
}

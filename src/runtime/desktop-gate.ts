import type { ToolCallDecision } from '../shared/autonomy.ts';

/*
 * What a desktop card can honestly say.
 *
 * The four tools that act on the owner's screen do not carry the application or the window in their
 * arguments: desktop_act carries one action key and coordinates, overlay_annotate carries shapes,
 * and session_resume and session_stop carry nothing at all. Where they act is in the observation the
 * turn looked at, so the card joins the call to that observation. When there is no observation, or
 * the last one is old, the card says so: a window name from four minutes ago is worse than none,
 * because it makes the owner approve the wrong thing with confidence.
 */

/** The last screen the turn looked at, as far as the hand said what was on it. */
export interface DesktopSeen {
  /** When the observation was taken, in epoch milliseconds. */
  at: number;
  /** The application in front, when the observation named one. */
  app?: string;
  /** The window or document, when the observation named one. */
  window?: string;
}

/** How old an observation may be and still be shown as the thing being acted on. */
export const observationFreshMs = 120_000;

const acts: Record<string, string> = {
  desktop_act: 'act on your screen',
  overlay_annotate: 'draw on your screen',
  session_resume: 'resume automation on your machine',
  session_stop: 'stop automation on your machine',
};

/**
 * The act in plain words, from the arguments the call carries.
 *
 * A desktop_act names exactly one action key, so the key is the act. Nothing here invents a place:
 * the place comes from the observation, not from this function.
 */
export function describeDesktopAct(tool: string, params: Record<string, unknown>): string {
  const base = acts[tool] ?? `use ${tool}`;
  if (tool !== 'desktop_act') return base;
  const action = params.action;
  const key =
    action && typeof action === 'object'
      ? Object.keys(action as Record<string, unknown>)[0]
      : undefined;
  return key ? `${key} on your screen` : base;
}

export interface DesktopTarget {
  /** What the card names, in the owner's words. */
  target: string;
  /** True when nothing current says where the act lands, so the card has to say that plainly. */
  unknown: boolean;
}

export function desktopTarget(
  seen: DesktopSeen | undefined,
  act: string,
  now: number,
): DesktopTarget {
  if (!seen) return { target: `${act}, on a screen the task has not looked at`, unknown: true };
  const age = Math.max(0, now - seen.at);
  const where = [seen.app, seen.window].filter(Boolean).join(', ');
  if (age > observationFreshMs)
    return {
      target: `${act}, on a screen last looked at ${Math.round(age / 1000)}s ago${where ? ` (${where} then)` : ''}`,
      unknown: true,
    };
  return {
    target: where
      ? `${act}, in ${where}`
      : `${act}, on the screen it looked at ${Math.round(age / 1000)}s ago`,
    unknown: false,
  };
}

export interface DesktopAsk {
  tool: string;
  params: Record<string, unknown>;
  seen?: DesktopSeen;
  now: number;
  turnId?: string;
}

export interface DesktopPort {
  /** True when a card was stored where the owner can answer it, false when there is nowhere to ask. */
  raise(request: {
    action: string;
    target: string;
    /* The exact arguments the call will run with, so the yes covers them and not just the act. */
    args: Record<string, unknown>;
    reason: string;
    turnId?: string;
  }): Promise<boolean>;
}

/**
 * Asks the owner before a tool touches the screen, and refuses this call until he answers.
 *
 * The refusal is the point: the card is in chat, and the turn that asked stops rather than doing it
 * anyway. This is the same shape an initiative turn already has, applied to a tool whose
 * classification alone let a task turn through.
 */
export async function askBeforeDesktopAct(
  port: DesktopPort | undefined,
  ask: DesktopAsk,
): Promise<ToolCallDecision> {
  const act = describeDesktopAct(ask.tool, ask.params);
  const { target, unknown } = desktopTarget(ask.seen, act, ask.now);
  const reason = unknown
    ? "This acts on the owner's screen and nothing current says where. The card says that plainly."
    : "This acts on the owner's screen.";
  if (!port)
    return {
      allow: false,
      reason: `Not run: ${target}. No way to ask was supplied, so it cannot run here.`,
    };
  const raised = await port.raise({
    action: ask.tool,
    target,
    args: ask.params,
    reason,
    ...(ask.turnId ? { turnId: ask.turnId } : {}),
  });
  // Saying a question is in chat when none was stored sends the owner looking for a card that does
  // Not exist, so the two cases say different things.
  return {
    allow: false,
    reason: raised
      ? `Not run: ${target}. The question is in chat; wait for the reply before acting on the screen.`
      : `Not run: ${target}. There is no conversation to ask in, so it cannot run here.`,
  };
}

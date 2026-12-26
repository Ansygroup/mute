/**
 * Explicit allocation of one request's character ceiling.
 *
 * History used to get whatever was left after the fixed parts, which on a measured turn
 * (tools 9,948 + system 6,114 against a 16,000 ceiling) was zero, silently. This module
 * makes the split a decision with a floor: safety/approval constraints and the newest
 * message are protected and are never trimmed to make room; memory, loaded tool schemas
 * and history shrink in that order; and when even the protected parts do not fit, the
 * answer is a refusal (fail closed), not a request with its constraints cut out.
 */

export interface ContextParts {
  /** Hard ceiling of the provider, in characters. */
  ceiling: number;
  /** Share of the ceiling a request is fitted to; the rest is headroom. Default 0.92. */
  targetShare?: number;
  /** Safety and approval constraints. Protected: never trimmed. */
  safety: number;
  /** Rest of the system message, outside the protected constraints. */
  system: number;
  /** Tool declarations actually shipped (index plus loaded schemas). */
  tools: number;
  /** Saved-memory block; rebuilt next turn, so it shrinks first. */
  memory?: number;
  /** The message being answered. Protected: never trimmed. */
  message: number;
  /** Characters reserved for one delegated worker's slice of this request. */
  workerSlice?: number;
  /** Smallest history worth carrying; below it the allocation refuses. Default 0. */
  minHistory?: number;
}

export interface ContextAllocation {
  ok: boolean;
  /** Why the allocation refused, when it did. */
  reason?: string;
  fitted: number;
  safety: number;
  system: number;
  tools: number;
  memory: number;
  message: number;
  workerSlice: number;
  history: number;
  /** Parts shrunk to fit, in the order they gave up characters. */
  trimmed: Array<{ part: 'memory' | 'tools' | 'system' | 'workerSlice'; characters: number }>;
}

const nonNegative = (value: number | undefined): number =>
  value !== undefined && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

export function allocateContext(parts: ContextParts): ContextAllocation {
  const fitted = Math.floor(parts.ceiling * (parts.targetShare ?? 0.92));
  const safety = nonNegative(parts.safety);
  const message = nonNegative(parts.message);
  let system = nonNegative(parts.system);
  let tools = nonNegative(parts.tools);
  let memory = nonNegative(parts.memory);
  let workerSlice = nonNegative(parts.workerSlice);
  const trimmed: ContextAllocation['trimmed'] = [];

  const protectedTotal = safety + message;
  const base = { fitted, safety, message, trimmed };
  if (protectedTotal > fitted) {
    return {
      ...base,
      ok: false,
      reason: `Protected safety constraints (${safety}) plus the message (${message}) exceed the fitted request size (${fitted}); refusing rather than trimming a constraint.`,
      system,
      tools,
      memory,
      workerSlice,
      history: 0,
    };
  }

  // Shrink in a fixed order: what is rebuilt next turn first, what the turn can reload
  // (tool schemas, via tool search) next, then non-protected system prose, then the
  // worker slice. Safety, the message and history's floor are not in this list.
  const minHistory = nonNegative(parts.minHistory);
  const shrink = (
    part: ContextAllocation['trimmed'][number]['part'],
    current: number,
    over: number,
  ): number => {
    const cut = Math.min(current, over);
    if (cut > 0) trimmed.push({ part, characters: cut });
    return current - cut;
  };
  let over = protectedTotal + system + tools + memory + workerSlice + minHistory - fitted;
  if (over > 0) {
    const before = memory;
    memory = shrink('memory', memory, over);
    over -= before - memory;
  }
  if (over > 0) {
    const before = tools;
    tools = shrink('tools', tools, over);
    over -= before - tools;
  }
  if (over > 0) {
    const before = system;
    system = shrink('system', system, over);
    over -= before - system;
  }
  if (over > 0) {
    const before = workerSlice;
    workerSlice = shrink('workerSlice', workerSlice, over);
    over -= before - workerSlice;
  }
  if (over > 0) {
    return {
      ...base,
      ok: false,
      reason: `Protected parts plus the minimum history (${minHistory}) exceed the fitted request size (${fitted}) by ${over}; refusing rather than trimming a constraint.`,
      system,
      tools,
      memory,
      workerSlice,
      history: 0,
    };
  }
  const history = fitted - (protectedTotal + system + tools + memory + workerSlice);
  return { ...base, ok: true, system, tools, memory, workerSlice, history };
}

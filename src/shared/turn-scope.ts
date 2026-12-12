// Which turn a model call belongs to, and how many calls into that turn it is. The request log
// Sees only the wire, so without this a slow call cannot be placed next to the turn that waited
// For it. `enterWith` sets it for the turn's own async context, which each turn already has.
import { AsyncLocalStorage } from 'node:async_hooks';

export type TurnScope = { turnId: string; calls: number };

const scope = new AsyncLocalStorage<TurnScope>();

export const enterTurn = (turnId: string): void => {
  scope.enterWith({ turnId, calls: 0 });
};

// The number of this call within its turn, starting at 1, or undefined outside a turn.
export const nextCallIndex = (): number | undefined => {
  const current = scope.getStore();
  if (!current) return undefined;
  current.calls += 1;
  return current.calls;
};

export const currentTurnId = (): string | undefined => scope.getStore()?.turnId;

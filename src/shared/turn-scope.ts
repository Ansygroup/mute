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

/**
 * The header this server's own gateway call carries, so the provider call behind it belongs to the
 * turn that waited for it.
 *
 * The keyless road reaches the provider from the gateway's request context, where neither the turn
 * nor the answer's lane is set, so without this a keyless turn would carry no provider marks and
 * the cheapest configuration would be the one with the blank numbers.
 */
export const turnHeader = 'x-mute-turn';

const turnIdShape = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The turn a gateway request says it answers, or undefined when the value is not a turn id. */
export function turnFromHeader(value: string | string[] | undefined): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return first !== undefined && turnIdShape.test(first) ? first : undefined;
}

/** The same init with the turn added to its headers, and nothing else touched. */
export function withTurnHeader<T extends object | undefined>(
  init: T,
  turnId: string | undefined,
): T {
  if (!turnId || !init) return init;
  const source = (init as { headers?: unknown }).headers;
  const headers = new Headers(source as Record<string, string> | undefined);
  headers.set(turnHeader, turnId);
  return { ...init, headers } as T;
}

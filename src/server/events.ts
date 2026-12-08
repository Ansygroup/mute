import { EventEmitter } from 'node:events';
import type { Activity } from '../shared/contracts.ts';

type DeltaEvent = {
  type: 'delta';
  ownerId: string;
  channel: string;
  threadId: string;
  turnId: string;
  text: string;
  streamId?: string;
  done?: boolean;
};
type ActivityEvent = { type: 'activity'; ownerId: string; items: Activity[] };
type TraceEvent = { type: 'trace'; ownerId: string; turnId: string };
type AckEvent = { type: 'ack'; ownerId: string; threadId: string; turnId: string };
type TrimmedEvent = {
  type: 'trimmed';
  ownerId: string;
  threadId: string;
  turnId: string;
  /** The trim left less than half the ceiling for the conversation. */
  starved?: boolean;
};
export type ServerEvent =
  | { type: 'refresh' }
  | { type: 'working' }
  | DeltaEvent
  | ActivityEvent
  | TraceEvent
  | AckEvent
  | TrimmedEvent;

export const events = new EventEmitter<{ event: [ServerEvent] }>();
events.setMaxListeners(50);
export function refresh() {
  events.emit('event', { type: 'refresh' });
}
export function working() {
  events.emit('event', { type: 'working' });
}
export function ack(event: Omit<AckEvent, 'type'>) {
  events.emit('event', { type: 'ack', ...event });
}
export function trimmed(event: Omit<TrimmedEvent, 'type'>) {
  events.emit('event', { type: 'trimmed', ...event });
}
export function delta(event: Omit<DeltaEvent, 'type'>) {
  events.emit('event', { type: 'delta', ...event });
}

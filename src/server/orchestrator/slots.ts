import type { Lane } from '../../shared/lane-limits.ts';
import type { LaneName, Lanes } from '../lanes.ts';
import type { SlotGate } from './dispatch.ts';

export interface LaneSlotOptions {
  lanes: Lanes;
  /** What the lease records as its holder, so a stuck worker can be traced to its task. */
  holder: string;
  lane?: LaneName;
  /** Workers are background work: they wait behind the owner's own turn, never ahead of it. */
  waiterClass?: Lane;
  signal?: AbortSignal;
}

/**
 * The dispatcher's slot is a lane lease. The deployment's lane caps then bound how many workers
 * run at once, and a worker's slot is released the moment its turn is over, the same way any other
 * lane user gives one back.
 */
export function laneSlots(options: LaneSlotOptions): SlotGate {
  const lane = options.lane ?? 'model';
  const waiterClass = options.waiterClass ?? 'background';
  return {
    acquire: async () => {
      const lease = await options.lanes.acquire(lane, options.holder, options.signal, waiterClass);
      return () => void lease.release().catch(() => {});
    },
  };
}

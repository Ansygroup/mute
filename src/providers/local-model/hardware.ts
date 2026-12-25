// What this computer can and cannot do, in words that stay true.
//
// A machine that cannot run the model is told so before anything is downloaded: a 2.3 GB download
// That ends in a failed load is the owner's time and bandwidth spent to learn a sentence this
// Module could have said first.

import { cpus } from 'node:os';
import type { ServerBuild } from './registry.ts';
import { noBuildSentence } from './registry.ts';
import { gib } from './download.ts';

/**
 * Weights plus the quantized cache for the served context, and the room the server needs around
 * them: 2.33 GB of weights, 1.25 GB of cache at 16,384 tokens, and about 1.4 GB of buffers and the
 * app. A machine below this is told the number it has rather than downloading 2.5 GB to find out.
 */
export const memoryNeededBytes = 5 * 1024 ** 3;

/** Beyond the download itself, so unpacking and the first load have somewhere to write. */
export const diskHeadroomBytes = 1 * 1024 ** 3;

export type MachineCode = 'platform' | 'memory' | 'disk';

export interface MachineVerdict {
  ok: boolean;
  code?: MachineCode;
  /** The sentence the owner reads. Empty when the machine can run it. */
  sentence?: string;
}

export function machineVerdict(input: {
  build: ServerBuild | undefined;
  totalMemoryBytes: number;
  freeDiskBytes: number | undefined;
  downloadBytes: number;
}): MachineVerdict {
  if (!input.build) return { ok: false, code: 'platform', sentence: noBuildSentence };
  if (input.totalMemoryBytes < memoryNeededBytes)
    return {
      ok: false,
      code: 'memory',
      sentence: `This computer has ${gib(input.totalMemoryBytes)} GB of memory, and Mute's own model needs about ${gib(memoryNeededBytes)} GB to load and answer. Add a key in Models, or connect a server you run yourself.`,
    };
  const needed = input.downloadBytes + diskHeadroomBytes;
  if (input.freeDiskBytes !== undefined && input.freeDiskBytes < needed)
    return {
      ok: false,
      code: 'disk',
      sentence: `Mute's own model needs ${gib(needed)} GB of free space and this computer has ${gib(input.freeDiskBytes)} GB. Free ${gib(needed - input.freeDiskBytes)} GB, then try again.`,
    };
  return { ok: true };
}

/**
 * Threads the server is given. One fewer than the machine has leaves the app responsive while the
 * model answers, and a laptop that reports 16 leaves the same headroom as one that reports 8.
 */
export function serverThreads(count = cpus().length): number {
  return Math.max(1, Math.min(8, count - 1));
}

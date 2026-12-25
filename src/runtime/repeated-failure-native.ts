/**
 * The repeated-failure table's addon, when this build has one.
 *
 * `crates/repeated-failure` holds the counting table in Rust and `repeated-failure.ts` holds the
 * same table in TypeScript. A build with the addon answers from Rust; a build without one answers
 * from TypeScript and must behave identically, because the desktop app ships to machines with no
 * Rust toolchain and a turn must not fail for the lack of a binary. Both tables read
 * `tests/fixtures/repeated-failure-cases.json`, which is what keeps them from drifting.
 *
 * The fallback here is silent on purpose. The loud half is
 * `scripts/repeated-failure-addon-check.mjs`: it loads the addon the build produced and fails when
 * there is not one, so a platform whose addon did not build is a red rather than a quiet
 * TypeScript answer.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FailureTable } from './repeated-failure.ts';

export interface NativeOutcome {
  count: number;
}

export interface NativeGuard {
  failed(key: string, tool: string): NativeOutcome;
  succeeded(tool: string): void;
}

export interface NativeAddon {
  RepeatedFailure: new () => NativeGuard;
}

export class NativeTable implements FailureTable {
  private readonly addon: NativeAddon;
  private guard: NativeGuard;

  constructor(addon: NativeAddon) {
    this.addon = addon;
    this.guard = new addon.RepeatedFailure();
  }

  failed(key: string, tool: string): { count: number } {
    const outcome = this.guard.failed(key, tool);
    const count = Number(outcome?.count);
    if (!Number.isInteger(count) || count < 1)
      throw new Error(`The repeated-failure addon answered a count of ${String(outcome?.count)}.`);
    return { count };
  }

  succeeded(tool: string): void {
    this.guard.succeeded(tool);
  }

  /* A new guard is a fresh count, which is what the owner's own words ask for. */
  reset(): void {
    this.guard = new this.addon.RepeatedFailure();
  }
}

/**
 * Where the addon is, when one was built into this tree. `configured` is the path the server read
 * from its own environment - a packaged app puts the file wherever its own layout says - and it
 * wins; otherwise the addon sits in `native/` beside the runtime that loads it. The configuration
 * is passed in rather than read here, because the architecture puts environment reads in server
 * composition and this file is the runtime.
 */
export function addonPath(configured?: string): string | undefined {
  const candidates = [
    configured,
    fileURLToPath(new URL('../../native/repeated-failure.node', import.meta.url)),
    join(process.cwd(), 'native', 'repeated-failure.node'),
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate));
}

/** The addon, or undefined when this build has none. */
export function loadAddon(path = addonPath()): NativeAddon | undefined {
  if (!path) return undefined;
  try {
    const addon = createRequire(import.meta.url)(path) as NativeAddon;
    return typeof addon?.RepeatedFailure === 'function' ? addon : undefined;
  } catch {
    return undefined;
  }
}

/** The table a turn uses: the addon's when there is one, this file's own otherwise. */
export function nativeTable(configured?: string): FailureTable | undefined {
  const addon = loadAddon(addonPath(configured));
  return addon ? new NativeTable(addon) : undefined;
}

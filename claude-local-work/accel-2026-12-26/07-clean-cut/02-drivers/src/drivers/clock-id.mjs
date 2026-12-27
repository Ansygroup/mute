// Original local drivers (2026-12-26): clock + id, injectable for tests.
import { randomUUID } from "node:crypto";

export class SystemClock {
  nowMs() { return Date.now(); }
  nowIso() { return new Date(this.nowMs()).toISOString(); }
}

export class FakeClock {
  #t;
  constructor(startMs = 0) {
    if (!Number.isFinite(startMs)) throw new TypeError("startMs must be finite");
    this.#t = startMs;
  }
  nowMs() { return this.#t; }
  nowIso() { return new Date(this.#t).toISOString(); }
  advance(ms) {
    if (!(ms >= 0)) throw new TypeError("advance ms must be >= 0");
    this.#t += ms;
    return this.#t;
  }
}

/**
 * Ids are unique per generator instance: prefix + monotonic counter +
 * random suffix (real driver) or a fixed suffix (deterministic tests).
 * No user data, no network, no clock dependence for uniqueness.
 */
export class IdGenerator {
  #counter = 0;
  constructor({ prefix = "id", suffix = null } = {}) {
    if (!/^[a-z][a-z0-9-]*$/.test(prefix)) throw new TypeError(`bad id prefix: ${prefix}`);
    this.prefix = prefix;
    this.suffix = suffix;
  }
  next(kind = "item") {
    if (!/^[a-z][a-z0-9-]*$/.test(kind)) throw new TypeError(`bad id kind: ${kind}`);
    this.#counter += 1;
    const tail = this.suffix ?? randomUUID().slice(0, 8);
    return `${this.prefix}-${kind}-${this.#counter}-${tail}`;
  }
}

export function createClockId({ clock = new SystemClock(), ids = new IdGenerator() } = {}) {
  return { clock, ids };
}

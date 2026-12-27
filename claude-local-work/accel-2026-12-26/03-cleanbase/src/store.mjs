// Original clean-base wiring (2026-12-26): durable single-file store.
// One JSON envelope {format, rev, data, checksum}; every mutation is a
// serialized transaction written temp-file -> fsync -> rename -> dir fsync,
// so a crash leaves either the old or the new revision, never a torn file.
// CAS: callers may pin expectedRev; a mismatch is a conflict, no write.
// Corrupt or future-format data throws; it is never silently reset.
import { createHash, randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, basename, join } from "node:path";

export class ConflictError extends Error {}
export class CorruptStoreError extends Error {}

export function canonical(value) {
  if (value === null || typeof value === "number" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    for (const k of keys)
      if (value[k] === undefined) throw new TypeError(`undefined field: ${k}`);
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  throw new TypeError(`not canonically serializable: ${typeof value}`);
}
export const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
export const hashOf = (value) => sha256(canonical(value));

const FORMAT = 1;

export class FileStore {
  #queue = Promise.resolve();
  constructor(filePath, initialData) {
    this.path = filePath;
    this.initialData = initialData;
    this.rev = null; // null until loaded/created
    this.data = null;
  }

  async #readEnvelope() {
    let raw;
    try {
      raw = await readFile(this.path, "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
    let env;
    try {
      env = JSON.parse(raw);
    } catch {
      throw new CorruptStoreError(`store is not valid JSON: ${this.path}`);
    }
    if (env.format !== FORMAT)
      throw new CorruptStoreError(`unsupported store format: ${env.format}`);
    if (!Number.isInteger(env.rev) || env.rev < 0 || typeof env.checksum !== "string")
      throw new CorruptStoreError("store envelope is malformed");
    if (hashOf({ rev: env.rev, data: env.data }) !== env.checksum)
      throw new CorruptStoreError("store checksum mismatch; refusing to reset");
    return env;
  }

  async #writeEnvelope(rev, data) {
    const env = { format: FORMAT, rev, data, checksum: hashOf({ rev, data }) };
    const tmp = join(dirname(this.path), `.${basename(this.path)}.${randomUUID()}.tmp`);
    const fh = await open(tmp, "w", 0o600);
    try {
      await fh.writeFile(canonical(env), "utf8");
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmp, this.path);
    const dh = await open(dirname(this.path), "r");
    try {
      await dh.sync();
    } finally {
      await dh.close();
    }
  }

  /** Load existing state, or create rev 0. Safe to call on every start. */
  async open() {
    return this.#enqueue(async () => {
      const env = await this.#readEnvelope();
      if (env) {
        this.rev = env.rev;
        this.data = env.data;
      } else {
        this.rev = 0;
        this.data = structuredClone(this.initialData);
        await this.#writeEnvelope(0, this.data);
      }
      return { rev: this.rev };
    });
  }

  #enqueue(fn) {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.catch(() => {});
    return run;
  }

  /** Read a deep copy; callers can never mutate stored state by reference. */
  async read() {
    return this.#enqueue(async () => {
      if (this.rev === null) throw new Error("store not open");
      return { rev: this.rev, data: structuredClone(this.data) };
    });
  }

  /**
   * Serialized transaction. mutator(draft) may return a result value.
   * If mutator throws, nothing is written and rev is unchanged.
   * expectedRev (optional) makes it compare-and-swap.
   */
  async transact(mutator, { expectedRev } = {}) {
    return this.#enqueue(async () => {
      if (this.rev === null) throw new Error("store not open");
      // Re-read from disk so a second process/instance cannot be clobbered
      // silently: if the file moved past our rev, adopt it before CAS check.
      const onDisk = await this.#readEnvelope();
      if (onDisk && onDisk.rev !== this.rev) {
        this.rev = onDisk.rev;
        this.data = onDisk.data;
      }
      if (expectedRev !== undefined && expectedRev !== this.rev)
        throw new ConflictError(`CAS conflict: expected rev ${expectedRev}, at ${this.rev}`);
      const draft = structuredClone(this.data);
      const result = mutator(draft);
      const nextRev = this.rev + 1;
      await this.#writeEnvelope(nextRev, draft);
      this.rev = nextRev;
      this.data = draft;
      return { rev: nextRev, result };
    });
  }

  /** Remove a leftover temp file if a caller knows its name (test/cleanup aid). */
  async discardTemp(name) {
    await unlink(join(dirname(this.path), name)).catch(() => {});
  }
}

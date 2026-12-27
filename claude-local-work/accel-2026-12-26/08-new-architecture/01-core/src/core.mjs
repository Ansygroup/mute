// Mute core, slice 1: one small shared state for slice cards, a hard
// budget, hash-chained evidence, cooperative cancellation, and sourced
// memory. Original code, Node standard library only, no dependencies.
//
// Design rules enforced here, not just documented:
//  - Cards carry references to inputs, never input content, so a packed
//    card (the only thing a worker receives) stays small by construction.
//  - No budget cap means no reservation means no start (fail-closed).
//  - A card cannot become "done" without at least one evidence record.
//  - Evidence records form a hash chain; tampering is detectable.
//  - Memory needs a source; forgetting erases content, leaving a tombstone.
//  - The whole state is plain JSON and snapshots carry a checksum.

import { createHash } from "node:crypto";

export class CoreError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CoreError";
    this.code = code;
  }
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KIND_RE = /^[a-z][a-z0-9-]{0,31}$/;

function fail(code, message) {
  throw new CoreError(code, message);
}

function checkId(id, what) {
  if (typeof id !== "string" || !ID_RE.test(id)) {
    fail("BAD_ID", `${what} id must match ${ID_RE}: ${String(id)}`);
  }
}

function checkText(value, what, max) {
  if (typeof value !== "string" || value.trim() === "") {
    fail("BAD_TEXT", `${what} must be a non-empty string`);
  }
  if (value.length > max) fail("TEXT_TOO_LONG", `${what} exceeds ${max} chars`);
  return value.trim();
}

function checkAmount(n, what) {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {
    fail("BAD_AMOUNT", `${what} must be a finite number >= 0`);
  }
  return n;
}

// Canonical JSON: object keys sorted recursively, so hashes do not depend
// on insertion order. Only JSON-safe values are accepted.
export function canonical(value) {
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  fail("NOT_JSON", `value of type ${typeof value} is not JSON-safe`);
}

export function digest(value) {
  return createHash("sha256").update(canonical(value), "utf8").digest("hex");
}

// Arabic-aware lexical normalisation for memory search: strip vowel marks
// and tatweel, fold alef/ya/ta-marbuta variants, fold Arabic-Indic digits.
export function normalize(text) {
  return String(text)
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .toLowerCase();
}

function tokens(text) {
  return normalize(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

// Cooperative cancellation token handed to a running card's executor.
export class CancelToken {
  #listeners = new Set();
  cancelled = false;
  reason = null;

  cancel(reason = "cancelled") {
    if (this.cancelled) return false;
    this.cancelled = true;
    this.reason = reason;
    for (const fn of this.#listeners) {
      try { fn(reason); } catch { /* a listener must not block cancellation */ }
    }
    this.#listeners.clear();
    return true;
  }

  onCancel(fn) {
    if (this.cancelled) { fn(this.reason); return () => {}; }
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  throwIfCancelled() {
    if (this.cancelled) fail("CANCELLED", `cancelled: ${this.reason}`);
  }
}

const TERMINAL = new Set(["done", "failed", "cancelled"]);

export class Core {
  #now;
  #tokens = new Map(); // cardId -> CancelToken, runtime only, never serialised
  #evidenceByCard = new Map(); // cardId -> records, index over state.evidence
  #memoryTokens = new Map(); // memoryId -> {version, set}, search cache
  state;

  constructor({ budgetCap = null, cardContextLimit = 8192, now = () => Date.now() } = {}) {
    if (budgetCap !== null) checkAmount(budgetCap, "budgetCap");
    if (!Number.isInteger(cardContextLimit) || cardContextLimit < 256) {
      fail("BAD_LIMIT", "cardContextLimit must be an integer >= 256 bytes");
    }
    this.#now = now;
    this.state = {
      v: 1,
      rev: 0,
      seq: 0,
      cardContextLimit,
      budget: { cap: budgetCap, reserved: 0, spent: 0, holds: {} },
      cards: {},
      evidence: [],
      memory: {},
    };
  }

  #touch() { this.state.rev += 1; }

  #card(id) {
    const card = this.state.cards[id];
    if (!card) fail("NO_CARD", `unknown card: ${id}`);
    return card;
  }

  // ---- slice cards -------------------------------------------------------

  addCard({ id, goal, inputs = [], deps = [], estCost = 0 } = {}) {
    checkId(id, "card");
    if (this.state.cards[id]) fail("DUP_CARD", `card already exists: ${id}`);
    checkAmount(estCost, "estCost");
    if (!Array.isArray(inputs) || !Array.isArray(deps)) {
      fail("BAD_CARD", "inputs and deps must be arrays");
    }
    const cleanInputs = inputs.map((input) => {
      if (!input || typeof input !== "object") fail("BAD_INPUT", "input must be an object");
      if ("content" in input || "text" in input) {
        fail("INPUT_CONTENT", "cards carry input references, not content");
      }
      const ref = checkText(input.ref, "input.ref", 512);
      const out = { ref };
      if (input.hash !== undefined) out.hash = checkText(input.hash, "input.hash", 128);
      if (input.bytes !== undefined) out.bytes = checkAmount(input.bytes, "input.bytes");
      return out;
    });
    const cleanDeps = [...new Set(deps)];
    for (const dep of cleanDeps) {
      if (dep === id) fail("SELF_DEP", `card depends on itself: ${id}`);
      if (!this.state.cards[dep]) fail("NO_DEP", `dependency must be added first: ${dep}`);
    }
    // Deps must already exist and are immutable, so cycles cannot form.
    const card = {
      id,
      goal: checkText(goal, "goal", 500),
      inputs: cleanInputs,
      deps: cleanDeps,
      estCost,
      status: "pending",
      attempts: 0,
      outcome: null,
    };
    this.state.cards[id] = card;
    this.#touch();
    return structuredClone(card);
  }

  // The minimal packet a worker receives: goal, input references, and for
  // each dependency only its evidence digests + short summaries. Refuses to
  // pack anything over the context limit instead of silently bloating.
  packCard(id) {
    const card = this.#card(id);
    const depEvidence = card.deps.map((dep) => ({
      card: dep,
      evidence: (this.#evidenceByCard.get(dep) ?? [])
        .map((e) => ({ kind: e.kind, summary: e.summary.slice(0, 200), hash: e.hash })),
    }));
    const packet = { id: card.id, goal: card.goal, inputs: card.inputs, depEvidence };
    const bytes = Buffer.byteLength(JSON.stringify(packet), "utf8");
    if (bytes > this.state.cardContextLimit) {
      fail("CONTEXT_OVER", `packed card ${id} is ${bytes} bytes, limit ${this.state.cardContextLimit}`);
    }
    return { ...packet, bytes };
  }

  #depsDone(card) {
    return card.deps.every((d) => this.state.cards[d].status === "done");
  }

  readyCards() {
    return Object.values(this.state.cards)
      .filter((c) => c.status === "pending" && this.#depsDone(c))
      .map((c) => c.id);
  }

  blockedCards() {
    return Object.values(this.state.cards)
      .filter((c) => c.status === "pending" && !this.#depsDone(c)
        && c.deps.some((d) => ["failed", "cancelled"].includes(this.state.cards[d].status)))
      .map((c) => c.id);
  }

  // ---- budget --------------------------------------------------------------

  setBudgetCap(cap) {
    checkAmount(cap, "budgetCap");
    const { spent, reserved } = this.state.budget;
    if (cap < spent + reserved) {
      fail("CAP_BELOW_COMMITTED", `cap ${cap} is below spent+reserved ${spent + reserved}`);
    }
    this.state.budget.cap = cap;
    this.#touch();
  }

  budgetView() {
    const b = this.state.budget;
    return {
      cap: b.cap,
      reserved: b.reserved,
      spent: b.spent,
      available: b.cap === null ? null : b.cap - b.reserved - b.spent,
      overrun: b.cap === null ? 0 : Math.max(0, b.spent - b.cap),
    };
  }

  #reserve(cardId, amount) {
    const b = this.state.budget;
    if (b.cap === null) fail("BUDGET_NO_CAP", "no budget cap set; refusing to spend");
    const existing = b.holds[cardId];
    if (existing !== undefined) {
      if (existing === amount) return; // idempotent re-reserve, no double hold
      fail("HOLD_EXISTS", `card ${cardId} already holds ${existing}`);
    }
    if (b.spent + b.reserved + amount > b.cap) {
      fail("BUDGET_OVER", `reserving ${amount} would exceed cap ${b.cap}`);
    }
    b.holds[cardId] = amount;
    b.reserved += amount;
  }

  #settle(cardId, actual) {
    const b = this.state.budget;
    const held = b.holds[cardId] ?? 0;
    delete b.holds[cardId];
    b.reserved -= held;
    b.spent += actual;
    // Actual spend above the cap is recorded, never hidden: budgetView()
    // exposes it as `overrun` and later reservations fail until cap rises.
  }

  #release(cardId) {
    const b = this.state.budget;
    const held = b.holds[cardId] ?? 0;
    delete b.holds[cardId];
    b.reserved -= held;
  }

  // ---- lifecycle -----------------------------------------------------------

  start(id) {
    const card = this.#card(id);
    if (card.status !== "pending") fail("BAD_STATE", `card ${id} is ${card.status}, not pending`);
    if (!this.#depsDone(card)) fail("DEPS_NOT_DONE", `dependencies of ${id} are not done`);
    this.packCard(id); // context limit is checked before any money moves
    this.#reserve(id, card.estCost);
    card.status = "running";
    card.attempts += 1;
    const token = new CancelToken();
    this.#tokens.set(id, token);
    this.#touch();
    return token;
  }

  addEvidence(cardId, { kind, summary, ref = null } = {}) {
    this.#card(cardId);
    if (typeof kind !== "string" || !KIND_RE.test(kind)) fail("BAD_KIND", `bad evidence kind: ${kind}`);
    const cleanSummary = checkText(summary, "evidence.summary", 500);
    const cleanRef = ref === null ? null : checkText(ref, "evidence.ref", 512);
    const prev = this.state.evidence.length
      ? this.state.evidence[this.state.evidence.length - 1].hash
      : "GENESIS";
    const record = {
      seq: ++this.state.seq,
      card: cardId,
      kind,
      summary: cleanSummary,
      ref: cleanRef,
      at: this.#now(),
      prev,
    };
    record.hash = digest(record);
    this.state.evidence.push(record);
    const list = this.#evidenceByCard.get(cardId) ?? [];
    list.push(record);
    this.#evidenceByCard.set(cardId, list);
    this.#touch();
    return structuredClone(record);
  }

  verifyEvidenceChain() {
    let prev = "GENESIS";
    for (const record of this.state.evidence) {
      const { hash, ...rest } = record;
      if (record.prev !== prev || digest(rest) !== hash) return false;
      prev = hash;
    }
    return true;
  }

  evidenceFor(cardId) {
    return (this.#evidenceByCard.get(cardId) ?? []).map((e) => structuredClone(e));
  }

  complete(id, { actualCost = null } = {}) {
    const card = this.#card(id);
    if (card.status !== "running") fail("BAD_STATE", `card ${id} is ${card.status}, not running`);
    const token = this.#tokens.get(id);
    if (token?.cancelled) fail("CANCELLED", `card ${id} was cancelled; it cannot complete`);
    if (!(this.#evidenceByCard.get(id)?.length)) {
      fail("NO_EVIDENCE", `card ${id} has no evidence; refusing to mark done`);
    }
    const actual = actualCost === null ? card.estCost : checkAmount(actualCost, "actualCost");
    this.#settle(id, actual);
    card.status = "done";
    card.outcome = { actualCost: actual, at: this.#now() };
    this.#tokens.delete(id);
    this.#touch();
    return structuredClone(card);
  }

  failCard(id, reason, { actualCost = 0 } = {}) {
    const card = this.#card(id);
    if (TERMINAL.has(card.status)) fail("BAD_STATE", `card ${id} is already ${card.status}`);
    checkAmount(actualCost, "actualCost");
    if (card.status === "running") this.#settle(id, actualCost);
    card.status = "failed";
    card.outcome = { reason: checkText(reason, "reason", 500), actualCost, at: this.#now() };
    this.#tokens.delete(id);
    this.#touch();
    return structuredClone(card);
  }

  // Cancellation: pending cards cancel immediately and cascade to pending
  // dependents (they can never run); running cards get their token fired
  // and move to "cancelling" until the executor acknowledges via
  // finishCancel(). Reservations of cancelled cards are released.
  cancel(id, reason = "cancelled by request") {
    const card = this.#card(id);
    if (TERMINAL.has(card.status)) return { id, status: card.status, cascaded: [] };
    if (card.status === "running") {
      card.status = "cancelling";
      card.outcome = { reason, at: this.#now() };
      this.#tokens.get(id)?.cancel(reason);
      this.#touch();
      return { id, status: "cancelling", cascaded: [] };
    }
    const cascaded = [];
    const queue = [id];
    while (queue.length) {
      const current = this.state.cards[queue.shift()];
      if (current.status !== "pending") continue;
      current.status = "cancelled";
      current.outcome = { reason: current.id === id ? reason : `dependency cancelled: ${id}`, at: this.#now() };
      this.#release(current.id);
      if (current.id !== id) cascaded.push(current.id);
      for (const other of Object.values(this.state.cards)) {
        if (other.status === "pending" && other.deps.includes(current.id)) queue.push(other.id);
      }
    }
    this.#touch();
    return { id, status: "cancelled", cascaded };
  }

  finishCancel(id, { actualCost = 0 } = {}) {
    const card = this.#card(id);
    if (card.status !== "cancelling") fail("BAD_STATE", `card ${id} is ${card.status}, not cancelling`);
    checkAmount(actualCost, "actualCost");
    this.#settle(id, actualCost);
    card.status = "cancelled";
    card.outcome = { ...card.outcome, actualCost };
    this.#tokens.delete(id);
    // Dependents of a cancelled card can never run: cascade now.
    const cascaded = [];
    for (const other of Object.values(this.state.cards)) {
      if (other.status === "pending" && other.deps.includes(id)) {
        cascaded.push(...this.cancel(other.id, `dependency cancelled: ${id}`).cascaded, other.id);
      }
    }
    this.#touch();
    return { id, status: "cancelled", cascaded };
  }

  cancelAll(reason = "cancelled by request") {
    const results = [];
    for (const card of Object.values(this.state.cards)) {
      if (!TERMINAL.has(card.status)) results.push(this.cancel(card.id, reason));
    }
    return results;
  }

  // Run ready cards in parallel waves through an injected executor.
  // Executor contract: async (packet, token) => { evidence: {kind, summary,
  // ref?}, actualCost? }. Returning without evidence fails the card; a
  // cancelled token settles it as cancelled. One card's failure blocks only
  // its dependents; the report says "partial" honestly.
  async runAll(executor, { maxParallel = 4 } = {}) {
    if (typeof executor !== "function") fail("BAD_EXECUTOR", "executor must be a function");
    if (!Number.isInteger(maxParallel) || maxParallel < 1) fail("BAD_LIMIT", "maxParallel must be >= 1");
    const report = { done: [], failed: [], cancelled: [], blocked: [], partial: false };

    for (;;) {
      const ready = this.readyCards().slice(0, maxParallel);
      if (ready.length === 0) break;
      await Promise.all(ready.map(async (id) => {
        let token;
        try {
          token = this.start(id);
        } catch (err) {
          // e.g. budget exhausted before start: fail this card, keep others.
          this.failCard(id, `${err.code ?? "ERROR"}: ${err.message}`);
          report.failed.push(id);
          return;
        }
        try {
          const result = await executor(this.packCard(id), token);
          if (token.cancelled || this.state.cards[id].status === "cancelling") {
            this.finishCancel(id, { actualCost: result?.actualCost ?? 0 });
            report.cancelled.push(id);
            return;
          }
          if (!result?.evidence) fail("NO_EVIDENCE", "executor returned no evidence");
          this.addEvidence(id, result.evidence);
          this.complete(id, { actualCost: result.actualCost ?? null });
          report.done.push(id);
        } catch (err) {
          const status = this.state.cards[id].status;
          if (token.cancelled || status === "cancelling") {
            this.finishCancel(id, { actualCost: 0 });
            report.cancelled.push(id);
          } else if (!TERMINAL.has(status)) {
            this.failCard(id, `${err.code ?? "ERROR"}: ${err.message}`);
            report.failed.push(id);
          }
        }
      }));
    }
    report.blocked = this.blockedCards();
    const total = Object.keys(this.state.cards).length;
    report.partial = report.done.length > 0 && report.done.length < total;
    report.budget = this.budgetView();
    return report;
  }

  // ---- memory --------------------------------------------------------------

  remember({ id, text, source, tags = [] } = {}) {
    checkId(id, "memory");
    const cleanText = checkText(text, "memory.text", 8000);
    const cleanSource = checkText(source, "memory.source (required)", 300);
    if (!Array.isArray(tags)) fail("BAD_TAGS", "tags must be an array");
    const cleanTags = tags.map((t) => checkText(t, "tag", 64));
    const existing = this.state.memory[id];
    const entry = {
      id,
      text: cleanText,
      source: cleanSource,
      tags: cleanTags,
      version: existing ? existing.version + 1 : 1,
      // Hash of the replaced text keeps the supersede chain auditable
      // without retaining the old content itself.
      supersedes: existing && !existing.forgotten ? digest(existing.text) : null,
      forgotten: false,
      at: this.#now(),
    };
    this.state.memory[id] = entry;
    this.#memoryTokens.delete(id);
    this.#touch();
    return structuredClone(entry);
  }

  recall(query, { limit = 5 } = {}) {
    const wanted = new Set(tokens(query));
    if (wanted.size === 0) return [];
    const scored = [];
    for (const entry of Object.values(this.state.memory)) {
      if (entry.forgotten) continue;
      let cached = this.#memoryTokens.get(entry.id);
      if (!cached || cached.version !== entry.version) {
        cached = { version: entry.version, set: new Set([...tokens(entry.text), ...entry.tags.flatMap(tokens)]) };
        this.#memoryTokens.set(entry.id, cached);
      }
      const hay = cached.set;
      let score = 0;
      for (const t of wanted) if (hay.has(t)) score += 1;
      if (score > 0) scored.push({ entry, score });
    }
    scored.sort((a, b) => b.score - a.score || b.entry.at - a.entry.at);
    // Small context: capped count, capped snippet, source always attached.
    return scored.slice(0, limit).map(({ entry, score }) => ({
      id: entry.id,
      text: entry.text.slice(0, 240),
      truncated: entry.text.length > 240,
      source: entry.source,
      version: entry.version,
      score,
    }));
  }

  forget(id) {
    checkId(id, "memory");
    const existing = this.state.memory[id];
    if (!existing) fail("NO_MEMORY", `unknown memory entry: ${id}`);
    // Content, source and tags are erased; only a content-free tombstone
    // remains so the entry cannot silently resurrect from an old snapshot
    // merge. (Snapshot restore is whole-state, so this is belt and braces.)
    this.#memoryTokens.delete(id);
    this.state.memory[id] = {
      id,
      forgotten: true,
      version: existing.version + 1,
      at: this.#now(),
    };
    this.#touch();
    return structuredClone(this.state.memory[id]);
  }

  // ---- snapshot --------------------------------------------------------------

  snapshot() {
    const state = structuredClone(this.state);
    return { format: "mute-core", v: 1, state, checksum: digest(state) };
  }

  static restore(snapshot, { now = () => Date.now() } = {}) {
    if (!snapshot || snapshot.format !== "mute-core" || snapshot.v !== 1) {
      fail("BAD_SNAPSHOT", "not a mute-core v1 snapshot");
    }
    if (digest(snapshot.state) !== snapshot.checksum) {
      fail("CORRUPT_SNAPSHOT", "snapshot checksum mismatch; refusing to load");
    }
    const core = new Core({
      budgetCap: snapshot.state.budget.cap,
      cardContextLimit: snapshot.state.cardContextLimit,
      now,
    });
    core.state = structuredClone(snapshot.state);
    for (const record of core.state.evidence) {
      const list = core.#evidenceByCard.get(record.card) ?? [];
      list.push(record);
      core.#evidenceByCard.set(record.card, list);
    }
    // Executors do not survive a restore: running/cancelling cards return
    // to pending and their holds are released, so work can restart cleanly
    // instead of pretending it is still in flight.
    for (const card of Object.values(core.state.cards)) {
      if (card.status === "running" || card.status === "cancelling") {
        card.status = "pending";
        card.outcome = { reason: "interrupted by restore", at: now() };
        core.#release(card.id);
      }
    }
    return core;
  }

  cardView(id) {
    return structuredClone(this.#card(id));
  }

  summary() {
    const counts = {};
    for (const card of Object.values(this.state.cards)) {
      counts[card.status] = (counts[card.status] ?? 0) + 1;
    }
    return {
      rev: this.state.rev,
      cards: counts,
      evidence: this.state.evidence.length,
      memory: Object.values(this.state.memory).filter((m) => !m.forgotten).length,
      budget: this.budgetView(),
    };
  }
}

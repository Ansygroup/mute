// Mute live layer — original local slice, synthetic data only.
// No network, no sending, no accounts. Pure logic + injected clock:
// event log (sequenced, deduplicated), swarm counters with denominators,
// notification coalescing (calm cadence), delivery gates, bundled
// approvals, and a stop / takeover control state machine.

import { createHash } from "node:crypto";

export const EVENT_KINDS = new Set([
  "task.started", "task.progress", "task.finished", "task.partial",
  "task.blocked", "task.failed",
  "slice.started", "slice.done", "slice.blocked", "slice.failed",
  "browser.opened", "browser.step", "browser.screenshot",
  "evidence.added", "approval.requested", "approval.resolved",
  "delivery.queued", "delivery.sent", "delivery.failed",
  "control.paused", "control.resumed", "control.takeover",
  "control.handback", "control.stopped",
]);

// Kinds that always interrupt Ansy immediately (material events).
export const URGENT_KINDS = new Set([
  "task.finished", "task.partial", "task.blocked", "task.failed",
  "approval.requested", "delivery.failed",
]);

const sha256 = (s) => createHash("sha256").update(s).digest("hex");

// ---------- event schema ----------
export function validateEvent(e) {
  const errors = [];
  if (!e || typeof e !== "object") return ["event must be an object"];
  if (!e.idempotencyKey || typeof e.idempotencyKey !== "string")
    errors.push("idempotencyKey required (string)");
  if (!e.taskId || typeof e.taskId !== "string") errors.push("taskId required");
  if (!EVENT_KINDS.has(e.kind)) errors.push(`unknown kind: ${e.kind}`);
  if (!e.summary || typeof e.summary !== "string" || !e.summary.trim())
    errors.push("summary required (human-readable, one line)");
  if (e.importance !== undefined &&
      !["routine", "important", "urgent"].includes(e.importance))
    errors.push("importance must be routine|important|urgent");
  if (e.denominator !== undefined) {
    const d = e.denominator;
    if (!Number.isInteger(d?.done) || !Number.isInteger(d?.total) ||
        d.done < 0 || d.total <= 0 || d.done > d.total)
      errors.push("denominator must be integers with 0 <= done <= total, total > 0");
  }
  // Evidence must be labelled: where it came from and whether it was measured.
  if (e.kind === "evidence.added" || e.evidence !== undefined) {
    const v = e.evidence;
    if (!v?.source) errors.push("evidence.source required (command/commit/file)");
    if (typeof v?.measured !== "boolean")
      errors.push("evidence.measured required (true=real run, false=synthetic/stand-in)");
    if (!v?.label) errors.push("evidence.label required (what this proves)");
  }
  if (e.sliceId !== undefined && typeof e.sliceId !== "string")
    errors.push("sliceId must be a string");
  return errors;
}

// ---------- append-only live feed ----------
export class LiveFeed {
  #events = [];
  #byKey = new Map();
  #seq = 0;
  #now;
  constructor(now = () => Date.now()) { this.#now = now; }

  // Returns {event, duplicate}. A replayed idempotencyKey returns the
  // original event and appends nothing — retries never double-report.
  append(input) {
    const errors = validateEvent(input);
    if (errors.length) throw new Error(`invalid event: ${errors.join("; ")}`);
    const prior = this.#byKey.get(input.idempotencyKey);
    if (prior) return { event: prior, duplicate: true };
    const event = Object.freeze({
      ...input,
      importance: input.importance ??
        (URGENT_KINDS.has(input.kind) ? "urgent" : "routine"),
      seq: ++this.#seq,
      at: this.#now(),
    });
    this.#events.push(event);
    this.#byKey.set(input.idempotencyKey, event);
    return { event, duplicate: false };
  }

  since(seq = 0) { return this.#events.filter((e) => e.seq > seq); }
  get length() { return this.#events.length; }
  all() { return [...this.#events]; }
}

// ---------- swarm counters (always with denominator) ----------
export function swarmCounters(events, totalSlices) {
  const state = new Map(); // sliceId -> last state
  for (const e of events) {
    if (!e.sliceId) continue;
    if (e.kind === "slice.started") state.set(e.sliceId, "running");
    else if (e.kind === "slice.done") state.set(e.sliceId, "done");
    else if (e.kind === "slice.blocked") state.set(e.sliceId, "blocked");
    else if (e.kind === "slice.failed") state.set(e.sliceId, "failed");
  }
  const c = { done: 0, running: 0, blocked: 0, failed: 0, pending: 0,
              total: totalSlices };
  for (const s of state.values()) c[s]++;
  c.pending = Math.max(0, totalSlices - state.size);
  c.label = `${c.done}/${c.total} done · ${c.running} running · ` +
            `${c.blocked} blocked · ${c.failed} failed · ${c.pending} pending`;
  return c;
}

// Honest task status: any failed/blocked slice => partial, never "done".
export function taskStatus(counters) {
  if (counters.done === counters.total) return "finished";
  if (counters.done > 0 && (counters.failed > 0 || counters.blocked > 0) &&
      counters.running === 0 && counters.pending === 0) return "partial";
  if (counters.done === 0 && counters.failed > 0 &&
      counters.running === 0 && counters.pending === 0) return "failed";
  if (counters.blocked > 0 && counters.running === 0 && counters.pending === 0)
    return "blocked";
  return "running";
}

// ---------- notification coalescer: calm cadence ----------
// Policy: start once, important progress at most every intervalMs,
// urgent kinds immediately, routine events fold into a digest.
// Identical summaries inside the window are suppressed (no nagging).
export class Notifier {
  #lastSentAt = -Infinity;
  #startedTasks = new Set();
  #pending = [];
  #recentSummaries = new Map(); // summary -> at
  #intervalMs; #now;
  constructor({ intervalMs = 10 * 60_000, now = () => Date.now() } = {}) {
    this.#intervalMs = intervalMs; this.#now = now;
  }

  // Returns {action: "send"|"digest"|"suppress", reason, digest?}
  consider(event) {
    const now = this.#now();
    const seenAt = this.#recentSummaries.get(event.summary);
    if (seenAt !== undefined && now - seenAt < this.#intervalMs &&
        event.importance !== "urgent")
      return { action: "suppress", reason: "duplicate summary in window" };
    this.#recentSummaries.set(event.summary, now);

    if (event.kind === "task.started") {
      if (this.#startedTasks.has(event.taskId))
        return { action: "suppress", reason: "start already announced" };
      this.#startedTasks.add(event.taskId);
      this.#lastSentAt = now;
      return { action: "send", reason: "task started" };
    }
    if (event.importance === "urgent" || URGENT_KINDS.has(event.kind)) {
      this.#lastSentAt = now;
      const digest = this.#drain();
      return { action: "send", reason: "material event", digest };
    }
    if (event.importance === "important" &&
        now - this.#lastSentAt >= this.#intervalMs) {
      this.#lastSentAt = now;
      const digest = this.#drain();
      return { action: "send", reason: "important progress, interval elapsed", digest };
    }
    this.#pending.push(event);
    if (now - this.#lastSentAt >= this.#intervalMs && this.#pending.length) {
      this.#lastSentAt = now;
      return { action: "digest", reason: "interval elapsed", digest: this.#drain() };
    }
    return { action: "digest", reason: "queued for digest", digest: null };
  }

  #drain() { const d = this.#pending; this.#pending = []; return d; }
  get pendingCount() { return this.#pending.length; }
}

// Fixed-shape digest Ansy can scan: done / running / blocked / next / evidence.
export function buildDigest({ counters, next, evidence = [] }) {
  const lines = [
    `انتهى: ${counters.done}/${counters.total}`,
    `يعمل الآن: ${counters.running} · بالانتظار: ${counters.pending}`,
    `محجوب/فشل: ${counters.blocked} محجوب · ${counters.failed} فشل`,
    `التالي: ${next ?? "—"}`,
  ];
  for (const v of evidence)
    lines.push(`دليل: ${v.label} [المصدر: ${v.source} · ` +
               `${v.measured ? "قياس حقيقي" : "صناعي/stand-in"}]`);
  if (!evidence.length) lines.push("دليل: لا دليل بعد — لا ادعاء إنجاز");
  return lines.join("\n");
}

// ---------- delivery gates (fail-closed, Ansy only) ----------
const CRITICAL = new Set(["money", "publish", "account", "third-party-data",
                          "delete-irreversible", "secret"]);
export function approvalHash(action) {
  return sha256(JSON.stringify({
    kind: action.kind, recipient: action.recipient,
    payload: action.payload ?? "", amount: action.amount ?? null,
  }));
}

// payload: {recipient, channel, kind, text?, attachments?[{name,bytes,sha256}],
//           evidence?[{source,measured,label}], approval?{hash,expiresAt,used}}
export function checkDelivery(payload, now = Date.now()) {
  const reasons = [];
  if (payload.recipient !== "ansy")
    reasons.push("recipient must be ansy (sole user); anyone else needs its own approval");
  if (!["whatsapp", "in-app", "email"].includes(payload.channel))
    reasons.push(`unknown channel: ${payload.channel}`);
  for (const a of payload.attachments ?? []) {
    if (!a.name || !Number.isInteger(a.bytes) || a.bytes < 0)
      reasons.push(`attachment ${a.name ?? "?"}: name and byte size required`);
    if (!/^[0-9a-f]{64}$/.test(a.sha256 ?? ""))
      reasons.push(`attachment ${a.name ?? "?"}: sha256 required`);
  }
  for (const v of payload.evidence ?? [])
    if (!v.source || typeof v.measured !== "boolean" || !v.label)
      reasons.push("every evidence item needs source + measured flag + label");
  if (CRITICAL.has(payload.kind)) {
    const ap = payload.approval;
    if (!ap) reasons.push(`critical kind "${payload.kind}" needs explicit approval`);
    else {
      if (ap.hash !== approvalHash(payload))
        reasons.push("approval hash mismatch (payload changed after approval)");
      if (ap.used) reasons.push("approval already used (single-use)");
      if (now > ap.expiresAt) reasons.push("approval expired");
    }
  }
  return { allowed: reasons.length === 0, reasons };
}

// Bundle approvals: one card per batch for ordinary external actions;
// every critical action keeps its own card. Never merges criticals away.
export function bundleApprovals(actions) {
  const cards = [];
  const ordinary = actions.filter((a) => !CRITICAL.has(a.kind));
  if (ordinary.length)
    cards.push({ type: "batch", actions: ordinary,
                 hash: sha256(ordinary.map(approvalHash).join(":")) });
  for (const a of actions.filter((x) => CRITICAL.has(x.kind)))
    cards.push({ type: "critical", actions: [a], hash: approvalHash(a) });
  return cards;
}

// ---------- control: pause / takeover / stop ----------
export class Control {
  #state = "running"; // running | paused | user-control | stopped
  get state() { return this.#state; }
  get agentMayAct() { return this.#state === "running"; }
  pause()    { return this.#go(["running"], "paused"); }
  resume()   { return this.#go(["paused"], "running"); }
  takeover() { return this.#go(["running", "paused"], "user-control"); }
  handback() { return this.#go(["user-control"], "paused"); } // resumes only via resume()
  stop()     { return this.#go(["running", "paused", "user-control"], "stopped"); }
  #go(from, to) {
    if (!from.includes(this.#state))
      throw new Error(`cannot go ${this.#state} -> ${to}`);
    this.#state = to;
    return to;
  }
}

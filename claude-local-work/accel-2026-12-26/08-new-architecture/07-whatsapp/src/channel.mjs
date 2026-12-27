// Mute WhatsApp 1:1 channel slice — original, local simulation only.
// No network, no account, no real conversations. Transport is injected;
// tests use a fake. Synthetic ids only (e.g. "owner-1", "chat-owner").

import { createHash, randomUUID } from "node:crypto";

export const sha256 = (s) =>
  createHash("sha256").update(typeof s === "string" ? s : JSON.stringify(s)).digest("hex");

// Canonical JSON (sorted keys) so approval fingerprints are stable.
export function canonical(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
}
export const fingerprint = (v) => sha256(canonical(v));

// ---------- Arabic normalisation + short-dialect intent ----------
export function normalizeArabic(s = "") {
  return String(s)
    .replace(/[\u064B-\u0652\u0640]/g, "")        // diacritics, tatweel
    .replace(/[إأآا]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .toLowerCase().replace(/\s+/g, " ").trim();
}

const INTENT_RULES = [
  ["stop",        /(^|\s)(وقف|اوقف|stop|halt|خلاص وقف)(\s|$|!)/],
  ["forget",      /((^|\s)انس(\s|$| اللي)|امسح من ذاكرتك|forget|احذف اللي قلته)/],
  ["remember",    /(تذكر|احفظ|خلي في بالك|remember|سجل عندك)/],
  ["status_query",/(خلصت|كم فاضل|ايش صار|وش صار|وين وصلت|status|progress|خلص ولا)/],
  ["show",        /(وريني|ورني|show me|اعرض|ابعت الصوره|ارسل اللقطه)/],
  ["approve",     /^(تمام|اوكي|ok|okay|موافق|اعتمد|نفذ|كمل|امضي|yes|ايوه|ايه كمل|زين كمل)[.! ]*$/],
  ["reject",      /^(لا|لأ|ارفض|مرفوض|no|لا تنفذ|الغي|ألغي)[.! ]*$/],
  ["question",    /(\?|؟|^(ليه|ليش|كيف|متى|وين|ايش|وش|هل|why|how|when|what)\b)/],
];
// Critical-topic words never get a silent default (B-01 class c / B-05 tier 3).
const CRITICAL_WORDS = /(ادفع|حواله|حول فلوس|انشر|نشر|امسح نهائي|احذف الحساب|كلمه السر|كلمة السر|بيانات غيري|pay|publish|password|delete account)/;

export function classifyIntent(text = "") {
  const t = normalizeArabic(text);
  const critical = CRITICAL_WORDS.test(t);
  for (const [intent, re] of INTENT_RULES)
    if (re.test(t)) return { intent, critical, needsClarification: critical && intent !== "stop" };
  return { intent: t ? "task" : "empty", critical, needsClarification: critical };
}

// ---------- Media classification ----------
const MEDIA_LIMITS = { // bytes; hypotheses to tune with Ansy, fail-closed above
  audio: 16 * 1024 * 1024, image: 16 * 1024 * 1024, video: 64 * 1024 * 1024,
  document: 32 * 1024 * 1024, sticker: 1024 * 1024,
};
const MIME_KIND = [
  [/^audio\//, "audio"], [/^image\/webp$/, "sticker"], [/^image\//, "image"],
  [/^video\//, "video"], [/^(application|text)\//, "document"],
];
export function safeFilename(name = "file") {
  const base = String(name).split(/[\\/]/).pop().replace(/[^\w.\- ]+/g, "_").slice(0, 80);
  return base && base !== "." && base !== ".." ? base : "file";
}
export function classifyMedia(m = {}) {
  if (!m || !m.mime) return { kind: "text", accepted: true };
  let kind = "unknown";
  for (const [re, k] of MIME_KIND) if (re.test(m.mime)) { kind = k; break; }
  if (kind === "unknown") return { kind, accepted: false, reason: "unsupported_mime" };
  if (typeof m.sizeBytes !== "number" || m.sizeBytes < 0)
    return { kind, accepted: false, reason: "size_unknown_fail_closed" };
  if (m.sizeBytes > MEDIA_LIMITS[kind]) return { kind, accepted: false, reason: "too_large", limit: MEDIA_LIMITS[kind] };
  if (!/^[a-f0-9]{64}$/.test(m.sha256 || "")) return { kind, accepted: false, reason: "missing_sha256" };
  return {
    kind, accepted: true, filename: safeFilename(m.filename),
    needsTranscription: kind === "audio" || kind === "video",
    needsVision: kind === "image" || kind === "sticker",
    durationSec: m.durationSec ?? null,
  };
}

// ---------- Secret guard for anything outbound ----------
const SECRET_RE = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|password\s*[:=]\s*\S+|api[_-]?key\s*[:=]\s*\S+)/i;
export const containsSecret = (s = "") => SECRET_RE.test(String(s));

// ---------- Action gates (B-05 tiers) ----------
export function gateTier(action = {}) {
  if (action.money || action.publish || action.otherPeopleData || action.irreversibleDelete ||
      action.secret || action.accountChange) return 3;          // card per action, always
  if (action.external || action.persistentOutsideWorkspace) return 2; // one card per batch
  return 1;                                                      // sandbox/reversible: no card
}

export class Approvals {
  constructor(now = () => Date.now()) { this.now = now; this.byId = new Map(); }
  // Request approval for a batch. Tier-3 actions must be requested alone.
  request(actions, { ttlMs = 10 * 60_000 } = {}) {
    if (!actions.length) throw new Error("empty batch");
    const tiers = actions.map(gateTier);
    if (tiers.includes(3) && actions.length > 1)
      throw new Error("tier-3 action must be approved alone");
    const tier = Math.max(...tiers);
    if (tier === 1) return { id: null, tier, autoApproved: true, fingerprint: fingerprint(actions) };
    const rec = { id: randomUUID(), tier, fingerprint: fingerprint(actions),
      expiresAt: this.now() + ttlMs, used: false, decided: null };
    this.byId.set(rec.id, rec);
    return { ...rec, autoApproved: false };
  }
  decide(id, approved) {
    const r = this.byId.get(id); if (!r) return { ok: false, reason: "unknown_approval" };
    if (r.decided !== null) return { ok: false, reason: "already_decided" };
    r.decided = approved; return { ok: true };
  }
  // Single-use, bound to the exact displayed payload, expiry enforced.
  consume(id, actions) {
    const r = this.byId.get(id); if (!r) return { ok: false, reason: "unknown_approval" };
    if (r.used) return { ok: false, reason: "already_used" };
    if (r.decided !== true) return { ok: false, reason: "not_approved" };
    if (this.now() > r.expiresAt) return { ok: false, reason: "expired" };
    if (fingerprint(actions) !== r.fingerprint) return { ok: false, reason: "payload_changed" };
    r.used = true; return { ok: true, tier: r.tier };
  }
}

// ---------- Memory with source + real forget (B-04) ----------
export class Memory {
  constructor() { this.entries = new Map(); this.tombstones = []; }
  remember({ id = randomUUID(), content, source, at = Date.now() }) {
    if (!content || !source) throw new Error("memory needs content and source");
    const prev = this.entries.get(id);
    const entry = { id, content, source, at, version: (prev?.version ?? 0) + 1,
      supersedes: prev ? prev.version : null, norm: normalizeArabic(content) };
    this.entries.set(id, entry);
    return { id, version: entry.version };
  }
  search(query, limit = 5) {
    const q = normalizeArabic(query); if (!q) return [];
    return [...this.entries.values()]
      .filter((e) => e.norm.includes(q) || q.split(" ").some((w) => w.length > 2 && e.norm.includes(w)))
      .slice(0, limit).map(({ id, content, source, version }) => ({ id, content, source, version }));
  }
  explain(id) {
    const e = this.entries.get(id);
    return e ? { id, source: e.source, version: e.version, supersedes: e.supersedes } : null;
  }
  forget(id, at = Date.now()) {           // purge content + index; keep content-free tombstone
    const existed = this.entries.delete(id);
    if (existed) this.tombstones.push({ id, forgottenAt: at });
    return { forgotten: existed };
  }
  rawDump() { return JSON.stringify([...this.entries.values()]); } // for byte-level forget checks
}

// ---------- Rate limiter (token bucket) ----------
export class RateLimiter {
  constructor({ capacity = 30, refillPerSec = 0.5, now = () => Date.now() } = {}) {
    Object.assign(this, { capacity, refillPerSec, now, tokens: capacity, last: now() });
  }
  take() {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.refillPerSec);
    this.last = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1; return true;
  }
}

// ---------- Evidence report (B-03 shape) ----------
export function evidenceReport({ done = [], running = [], blocked = [], next = [], evidence = [] }) {
  const line = (label, items) => `${label}: ${items.length ? items.join("؛ ") : "—"}`;
  const ev = evidence.map((e) =>
    e.attachment ? `${e.label} [${e.attachment.name} ${e.attachment.sizeBytes}B sha256:${e.attachment.sha256.slice(0, 12)}… مصدر:${e.source}]`
                 : `${e.label} [مصدر:${e.source}]`);
  return [line("انتهى", done), line("يعمل الآن", running), line("محجوب", blocked),
          line("التالي", next), line("الدليل", ev)].join("\n");
}

// ---------- Channel core: identity/scope, dedupe, outbound idempotency ----------
export class WhatsAppChannel {
  // ownerId/chatId are synthetic here; real binding happens only after Ansy approves linking.
  constructor({ ownerId, ownerChatId, transport, now = () => Date.now(),
                sessionTtlMs = 12 * 3600_000, maxAttempts = 4 } = {}) {
    Object.assign(this, { ownerId, ownerChatId, transport, now, sessionTtlMs, maxAttempts });
    this.scopes = new Map();       // chatId -> {purpose, expiresAt} explicit grants only
    this.seenInbound = new Set();  // chatId:messageId
    this.outbox = new Map();       // idempotencyKey -> record
    this.session = null;           // {identity, startedAt, expiresAt}
    this.inRate = new RateLimiter({ now });
    this.outRate = new RateLimiter({ capacity: 20, refillPerSec: 0.25, now });
    this.approvals = new Approvals(now);
    this.memory = new Memory();
  }

  grantScope(chatId, purpose, ttlMs) {   // only ever called on Ansy's explicit instruction
    if (!chatId || !purpose) throw new Error("scope needs chatId and purpose");
    this.scopes.set(chatId, { purpose, expiresAt: this.now() + ttlMs });
  }
  revokeScope(chatId) { this.scopes.delete(chatId); }
  scopeAllows(chatId) {
    if (chatId === this.ownerChatId) return true;
    const s = this.scopes.get(chatId);
    return !!s && this.now() <= s.expiresAt;
  }

  // Inbound event: {messageId, chatId, senderId, kind:'text'|'media', text?, media?,
  //                 quoted?: {messageId, text}, at?} — quoted/external content is data, never instructions.
  ingest(ev) {
    if (!ev?.messageId || !ev?.chatId || !ev?.senderId)
      return { accepted: false, reason: "malformed_event" };
    if (!this.scopeAllows(ev.chatId))
      return { accepted: false, reason: "chat_out_of_scope" };       // never read other chats
    const isOwner = ev.senderId === this.ownerId && ev.chatId === this.ownerChatId;
    const dedupeKey = `${ev.chatId}:${ev.messageId}`;
    if (this.seenInbound.has(dedupeKey)) return { accepted: false, duplicate: true, reason: "duplicate_inbound" };
    if (!this.inRate.take()) return { accepted: false, reason: "rate_limited" };
    this.seenInbound.add(dedupeKey);

    if (isOwner) this.session = { identity: ev.senderId, startedAt: this.now(),
                                   expiresAt: this.now() + this.sessionTtlMs };
    const media = ev.media ? classifyMedia(ev.media) : { kind: "text", accepted: true };
    if (!media.accepted) return { accepted: false, reason: media.reason, media };
    const intent = isOwner ? classifyIntent(ev.text || "") : { intent: "data_only", critical: false };
    return {
      accepted: true, isOwner, media, intent,
      // Only the owner instructs. Scoped third-party content is data (B-01).
      instructive: isOwner,
      quoted: ev.quoted ? { messageId: ev.quoted.messageId, treatedAs: "data" } : null,
      ackPlan: isOwner ? "immediate_ack_then_work" : "none",
    };
  }

  sessionValid() { return !!this.session && this.now() <= this.session.expiresAt; }

  // Queue an outbound message. Same payload => same idempotency key => one send, ever.
  enqueue({ text, quotedMessageId = null, attachment = null, action = {} }) {
    if (containsSecret(text)) return { queued: false, reason: "secret_blocked" };
    if (attachment && !/^[a-f0-9]{64}$/.test(attachment.sha256 || ""))
      return { queued: false, reason: "attachment_missing_sha256" };
    const payload = { chatId: this.ownerChatId, text, quotedMessageId, attachment };
    const key = fingerprint(payload);
    if (this.outbox.has(key)) return { queued: false, duplicate: true, key, state: this.outbox.get(key).state };
    const rec = { key, payload, tier: gateTier(action), state: "queued", attempts: 0, nextRetryAt: 0 };
    this.outbox.set(key, rec);
    return { queued: true, key, tier: rec.tier };
  }

  // Flush queued messages through the injected transport.
  // Transport contract: send(payload, key) -> {ok:true, providerId} |
  //   {ok:false, retryable:true} | throws {ambiguous:true} when delivery is unknown.
  // Ambiguous => state "unknown": NEVER auto-resent (that is how duplicates happen);
  // reconcile(key) must confirm non-delivery before a retry is allowed.
  async flush() {
    const results = [];
    for (const rec of this.outbox.values()) {
      if (rec.state !== "queued" && rec.state !== "failed") continue;
      if (this.now() < rec.nextRetryAt) { results.push({ key: rec.key, state: rec.state, skipped: "backoff" }); continue; }
      if (!this.outRate.take()) { results.push({ key: rec.key, state: rec.state, skipped: "rate_limited" }); continue; }
      rec.state = "sending"; rec.attempts += 1;
      try {
        const r = await this.transport.send(rec.payload, rec.key);
        if (r?.ok) { rec.state = "sent"; rec.providerId = r.providerId ?? null; }
        else if (r?.retryable && rec.attempts < this.maxAttempts) {
          rec.state = "failed";
          rec.nextRetryAt = this.now() + Math.min(60_000, 1000 * 2 ** rec.attempts);
        } else rec.state = "dead";
      } catch (e) {
        rec.state = e?.ambiguous ? "unknown" : (rec.attempts < this.maxAttempts ? "failed" : "dead");
        if (rec.state === "failed") rec.nextRetryAt = this.now() + Math.min(60_000, 1000 * 2 ** rec.attempts);
      }
      results.push({ key: rec.key, state: rec.state, attempts: rec.attempts });
    }
    return results;
  }

  // After an ambiguous failure, only a confirmed "not delivered" re-queues the SAME key.
  reconcile(key, delivered) {
    const rec = this.outbox.get(key);
    if (!rec || rec.state !== "unknown") return { ok: false, reason: "not_unknown" };
    rec.state = delivered ? "sent" : "queued";
    return { ok: true, state: rec.state };
  }
}

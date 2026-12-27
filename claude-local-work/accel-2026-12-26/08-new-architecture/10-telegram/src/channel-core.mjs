// Shared channel core for Mute 1:1 channels (Telegram + WhatsApp).
// Original local slice, synthetic data only: no network, no account,
// no real conversations. Adapters translate wire shapes to/from the
// canonical envelope; ALL policy lives here once, never per-adapter.
import { createHash, randomUUID } from "node:crypto";

export const sha256Hex = (input) =>
  createHash("sha256").update(typeof input === "string" ? input : JSON.stringify(input)).digest("hex");

// Stable serialisation for fingerprints (key order independent).
export function stable(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  return "{" + Object.keys(value).sort()
    .map((k) => JSON.stringify(k) + ":" + stable(value[k])).join(",") + "}";
}
export const fingerprintOf = (value) => sha256Hex(stable(value));

// --- Arabic-aware short intent (deterministic first, model later) ---
export function normalizeAr(s = "") {
  return String(s)
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .toLowerCase().replace(/\s+/g, " ").trim();
}
const INTENT_TABLE = [
  ["stop", /(^|\s)(وقف|اوقف|stop)(\s|$|!)/],
  ["forget", /(^|\s)انس(\s|$)|forget|امسح من ذاكرتك/],
  ["remember", /تذكر|احفظ عندك|remember/],
  ["status", /خلصت|كم فاضل|وش صار|ايش صار|وين وصلت|status/],
  ["show_live", /وريني لايف|ورني لايف|show live|اعرض الجهاز/],
  ["take_control", /امسك التحكم|take control|انا اتحكم/],
  ["give_back", /رجع التحكم|رجع لك التحكم|give back|كمل انت/],
  ["show", /وريني|ورني|show me|اعرض/],
  ["approve", /^(تمام|اوكي|ok|موافق|اعتمد|كمل|yes)[.! ]*$/],
  ["reject", /^(لا|ارفض|مرفوض|no|الغي)[.! ]*$/],
];
const CRITICAL = /ادفع|حواله|انشر|نشر عام|احذف الحساب|كلمه السر|بيانات غيري|pay|publish|password/;
export function classifyIntent(text = "") {
  const t = normalizeAr(text);
  const critical = CRITICAL.test(t);
  for (const [intent, re] of INTENT_TABLE)
    if (re.test(t)) return { intent, critical, clarify: critical && intent !== "stop" };
  return { intent: t ? "task" : "empty", critical, clarify: critical };
}

// --- Media policy (limits are hypotheses to tune with Ansy; fail closed) ---
export const MEDIA_LIMITS = {
  voice: 16 * 1024 * 1024, audio: 16 * 1024 * 1024, image: 16 * 1024 * 1024,
  video: 64 * 1024 * 1024, document: 32 * 1024 * 1024, sticker: 1024 * 1024,
};
export function safeName(name = "file") {
  const leaf = String(name).split(/[\\/]/).filter(Boolean).pop() || "file";
  const clean = leaf.replace(/[^\w.\- ]+/g, "_").slice(0, 80);
  return clean && clean !== "." && clean !== ".." ? clean : "file";
}
export function validateMedia(m) {
  if (!m) return { kind: "text", ok: true };
  const limit = MEDIA_LIMITS[m.kind];
  if (!limit) return { kind: m.kind || "unknown", ok: false, reason: "unsupported_kind" };
  if (!Number.isFinite(m.sizeBytes) || m.sizeBytes < 0)
    return { kind: m.kind, ok: false, reason: "size_unknown_fail_closed" };
  if (m.sizeBytes > limit) return { kind: m.kind, ok: false, reason: "too_large", limit };
  if (!/^[a-f0-9]{64}$/.test(m.sha256 || ""))
    return { kind: m.kind, ok: false, reason: "missing_sha256" };
  return { kind: m.kind, ok: true, filename: safeName(m.filename),
           needsTranscription: m.kind === "voice" || m.kind === "audio" || m.kind === "video",
           needsVision: m.kind === "image" || m.kind === "sticker" };
}

// --- Outbound secret guard ---
const SECRET_RE = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}|BEGIN [A-Z ]*PRIVATE KEY|password\s*[:=]\s*\S+|api[_-]?key\s*[:=]\s*\S+)/i;
export const hasSecret = (s = "") => SECRET_RE.test(String(s));

// --- Gates: 1 sandbox/reversible, 2 external/persistent batch, 3 always alone ---
export function gateTier(a = {}) {
  if (a.money || a.publish || a.otherPeopleData || a.irreversibleDelete ||
      a.secret || a.accountChange || a.privacy) return 3;
  if (a.external || a.persistentOutsideWorkspace) return 2;
  return 1;
}
export class ApprovalBook {
  constructor(now = () => Date.now()) { this.now = now; this.rows = new Map(); }
  request(actions, ttlMs = 10 * 60_000) {
    if (!actions?.length) throw new Error("empty batch");
    const tiers = actions.map(gateTier);
    if (tiers.includes(3) && actions.length > 1)
      throw new Error("tier-3 action must be approved alone");
    const tier = Math.max(...tiers);
    if (tier === 1) return { id: null, tier, auto: true, fingerprint: fingerprintOf(actions) };
    const row = { id: randomUUID(), tier, fingerprint: fingerprintOf(actions),
                  expiresAt: this.now() + ttlMs, decided: null, used: false };
    this.rows.set(row.id, row);
    return { ...row, auto: false };
  }
  decide(id, approved) {
    const r = this.rows.get(id);
    if (!r) return { ok: false, reason: "unknown_approval" };
    if (r.decided !== null) return { ok: false, reason: "already_decided" };
    if (this.now() > r.expiresAt) return { ok: false, reason: "expired" };
    r.decided = approved; return { ok: true };
  }
  consume(id, actions) {
    const r = this.rows.get(id);
    if (!r) return { ok: false, reason: "unknown_approval" };
    if (r.used) return { ok: false, reason: "already_used" };
    if (r.decided !== true) return { ok: false, reason: "not_approved" };
    if (this.now() > r.expiresAt) return { ok: false, reason: "expired" };
    if (fingerprintOf(actions) !== r.fingerprint) return { ok: false, reason: "payload_changed" };
    r.used = true; return { ok: true, tier: r.tier };
  }
}

// --- Memory with mandatory source; forget purges bytes, keeps tombstone ---
export class MemoryStore {
  constructor() { this.rows = new Map(); this.tombstones = []; }
  remember({ id = randomUUID(), content, source, at = Date.now() }) {
    if (!content || !source) throw new Error("memory needs content and source");
    const prev = this.rows.get(id);
    const row = { id, content, source, at, version: (prev?.version ?? 0) + 1,
                  supersedes: prev?.version ?? null, norm: normalizeAr(content) };
    this.rows.set(id, row);
    return { id, version: row.version };
  }
  search(query, limit = 5) {
    const q = normalizeAr(query); if (!q) return [];
    return [...this.rows.values()]
      .filter((r) => r.norm.includes(q))
      .slice(0, limit)
      .map(({ id, content, source, version }) => ({ id, content, source, version }));
  }
  explain(id) {
    const r = this.rows.get(id);
    return r ? { id, source: r.source, version: r.version, supersedes: r.supersedes } : null;
  }
  forget(id, at = Date.now()) {
    const existed = this.rows.delete(id);
    if (existed) this.tombstones.push({ id, forgottenAt: at }); // no content kept
    return { forgotten: existed };
  }
  dump() { return JSON.stringify([...this.rows.values()]); }
}

// --- Token bucket, per identity ---
export class Bucket {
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

// --- Live device control state (shared by both channels) ---
// States: idle -> live (owner watching, Mute acting) -> owner_control
//         any -> stopped. Give-back is explicit; never auto-resume.
export class LiveControl {
  constructor(now = () => Date.now()) {
    this.now = now; this.state = "idle"; this.pending = [];
    this.consent = null; this.recording = false;
  }
  startLive({ surface, ttlMs, recording = false }) {
    if (!surface || !ttlMs) throw new Error("live needs surface and ttl");
    this.consent = { surface, expiresAt: this.now() + ttlMs, recording };
    this.recording = recording; this.state = "live";
    return { state: this.state, indicator: true, expiresAt: this.consent.expiresAt };
  }
  queueAction(action) {
    if (this.state !== "live") return { queued: false, reason: "not_live_mute_acting" };
    if (this.now() > this.consent.expiresAt) { this.stop(); return { queued: false, reason: "consent_expired" }; }
    this.pending.push(action); return { queued: true, depth: this.pending.length };
  }
  takeControl() {           // owner grabs: freeze Mute, drop queued actions
    const dropped = this.pending.length; this.pending = [];
    this.state = "owner_control";
    return { state: this.state, dropped };
  }
  giveBack() {              // explicit owner action only
    if (this.state !== "owner_control") return { ok: false, reason: "not_owner_control" };
    this.state = this.consent && this.now() <= this.consent.expiresAt ? "live" : "idle";
    return { ok: true, state: this.state };
  }
  stop() {
    this.pending = []; this.state = "stopped"; this.recording = false; this.consent = null;
    return { state: this.state };
  }
  snapshot() {
    return { state: this.state, pending: this.pending.length, recording: this.recording,
             indicator: this.state === "live" || this.state === "owner_control" };
  }
}

// --- Canonical channel: one owner today, registry-shaped for everyone later ---
// tenants: Map tenantId -> { ownerId, chatId }. Today exactly one entry
// (Ansy on his laptop). Adding a user later = one entry + own MemoryStore/
// ApprovalBook instance per tenant; no policy code changes, no weight now.
export class ChannelCore {
  constructor({ channel, tenants, transport, now = () => Date.now(),
                sessionTtlMs = 12 * 3600_000, maxAttempts = 4 }) {
    if (!tenants?.size) throw new Error("at least one tenant required");
    Object.assign(this, { channel, tenants, transport, now, sessionTtlMs, maxAttempts });
    this.seen = new Set();               // channel:chatId:messageId
    this.outbox = new Map();             // idempotencyKey -> record
    this.sessions = new Map();           // tenantId -> {identity, expiresAt}
    this.scopes = new Map();             // chatId -> {purpose, expiresAt} explicit grants
    this.inBuckets = new Map(); this.outBucket = new Bucket({ capacity: 20, refillPerSec: 0.25, now });
    this.approvals = new ApprovalBook(now);
    this.memory = new MemoryStore();
    this.live = new LiveControl(now);
  }
  tenantFor(chatId, senderId) {
    for (const [id, t] of this.tenants)
      if (t.chatId === chatId && t.ownerId === senderId) return id;
    return null;
  }
  grantScope(chatId, purpose, ttlMs) {
    if (!chatId || !purpose) throw new Error("scope needs chatId and purpose");
    this.scopes.set(chatId, { purpose, expiresAt: this.now() + ttlMs });
  }
  scopeAllows(chatId) {
    for (const t of this.tenants.values()) if (t.chatId === chatId) return true;
    const s = this.scopes.get(chatId);
    return !!s && this.now() <= s.expiresAt;
  }
  // Canonical inbound envelope (adapters produce this):
  // {messageId, chatId, senderId, chatType:'private'|other, text?, media?,
  //  quoted?:{messageId}, forwarded?:bool, callback?:{approvalId, decision}}
  ingest(env) {
    if (!env?.messageId || !env?.chatId || !env?.senderId)
      return { accepted: false, reason: "malformed" };
    if (env.chatType !== "private")
      return { accepted: false, reason: "not_private_1to1" };   // groups never instruct
    if (!this.scopeAllows(env.chatId))
      return { accepted: false, reason: "chat_out_of_scope" };  // never read other chats
    const dedupe = `${this.channel}:${env.chatId}:${env.messageId}`;
    if (this.seen.has(dedupe)) return { accepted: false, duplicate: true, reason: "duplicate_inbound" };
    let bucket = this.inBuckets.get(env.senderId);
    if (!bucket) { bucket = new Bucket({ now: this.now }); this.inBuckets.set(env.senderId, bucket); }
    if (!bucket.take()) return { accepted: false, reason: "rate_limited" };
    this.seen.add(dedupe);

    const tenantId = this.tenantFor(env.chatId, env.senderId);
    const isOwner = tenantId !== null && !env.forwarded;
    if (isOwner) this.sessions.set(tenantId,
      { identity: env.senderId, expiresAt: this.now() + this.sessionTtlMs });
    const media = validateMedia(env.media);
    if (!media.ok) return { accepted: false, reason: media.reason, media };
    const intent = isOwner ? classifyIntent(env.text || "")
                           : { intent: "data_only", critical: false, clarify: false };
    return { accepted: true, isOwner, tenantId, media, intent,
             instructive: isOwner,   // quoted/forwarded/third-party = data, never instructions
             quoted: env.quoted ? { messageId: env.quoted.messageId, treatedAs: "data" } : null,
             callback: env.callback || null,
             ack: isOwner ? "immediate_ack_then_work" : "none" };
  }
  sessionValid(tenantId) {
    const s = this.sessions.get(tenantId);
    return !!s && this.now() <= s.expiresAt;
  }
  // Outbound: results/files travel as real attachments with byte size +
  // sha256 in the caption. A bare local path is rejected, never sent alone.
  enqueue({ tenantId, text = "", quotedMessageId = null, attachment = null, action = {} }) {
    if (hasSecret(text)) return { queued: false, reason: "secret_blocked" };
    if (/^\s*(\/home\/|\/Users\/|[A-Za-z]:\\)\S+\s*$/.test(text) && !attachment)
      return { queued: false, reason: "path_alone_rejected_attach_the_file" };
    if (attachment) {
      if (!/^[a-f0-9]{64}$/.test(attachment.sha256 || ""))
        return { queued: false, reason: "attachment_missing_sha256" };
      if (!Number.isFinite(attachment.sizeBytes))
        return { queued: false, reason: "attachment_size_unknown" };
      attachment = { name: safeName(attachment.name), sizeBytes: attachment.sizeBytes,
                     sha256: attachment.sha256, kind: attachment.kind || "document" };
    }
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return { queued: false, reason: "unknown_tenant" };
    const caption = attachment
      ? `${text}\n${attachment.name} — ${attachment.sizeBytes} bytes — sha256:${attachment.sha256}`.trim()
      : text;
    const payload = { chatId: tenant.chatId, text: caption, quotedMessageId, attachment };
    const key = fingerprintOf({ channel: this.channel, ...payload });
    if (this.outbox.has(key))
      return { queued: false, duplicate: true, key, state: this.outbox.get(key).state };
    const rec = { key, payload, tier: gateTier(action), state: "queued", attempts: 0, nextRetryAt: 0 };
    this.outbox.set(key, rec);
    return { queued: true, key, tier: rec.tier };
  }
  // Transport contract: send(payload,key) -> {ok,providerId} |
  // {ok:false,retryable} | throws {ambiguous:true} (delivery unknown).
  // Ambiguous -> "unknown": NEVER auto-resent; reconcile() decides.
  async flush() {
    const out = [];
    for (const rec of this.outbox.values()) {
      if (rec.state !== "queued" && rec.state !== "failed") continue;
      if (this.now() < rec.nextRetryAt) { out.push({ key: rec.key, state: rec.state, skipped: "backoff" }); continue; }
      if (!this.outBucket.take()) { out.push({ key: rec.key, state: rec.state, skipped: "rate_limited" }); continue; }
      rec.state = "sending"; rec.attempts += 1;
      try {
        const r = await this.transport.send(rec.payload, rec.key);
        if (r?.ok) { rec.state = "sent"; rec.providerId = r.providerId ?? null; }
        else if (r?.retryable && rec.attempts < this.maxAttempts) {
          rec.state = "failed";
          rec.nextRetryAt = this.now() + Math.min(60_000, 1000 * 2 ** rec.attempts);
        } else rec.state = "dead";
      } catch (e) {
        rec.state = e?.ambiguous ? "unknown"
          : (rec.attempts < this.maxAttempts ? "failed" : "dead");
        if (rec.state === "failed")
          rec.nextRetryAt = this.now() + Math.min(60_000, 1000 * 2 ** rec.attempts);
      }
      out.push({ key: rec.key, state: rec.state, attempts: rec.attempts });
    }
    return out;
  }
  reconcile(key, delivered) {
    const rec = this.outbox.get(key);
    if (!rec || rec.state !== "unknown") return { ok: false, reason: "not_unknown" };
    rec.state = delivered ? "sent" : "queued"; // same key re-queued only on confirmed non-delivery
    return { ok: true, state: rec.state };
  }
}

// Evidence report shape shared by both channels (done/running/blocked/next/evidence).
export function evidenceReport({ done = [], running = [], blocked = [], next = [], evidence = [] }) {
  const line = (label, items) => `${label}: ${items.length ? items.join("؛ ") : "—"}`;
  const ev = evidence.map((e) => e.attachment
    ? `${e.label} [${e.attachment.name} ${e.attachment.sizeBytes}B sha256:${e.attachment.sha256} مصدر:${e.source}]`
    : `${e.label} [مصدر:${e.source}]`);
  return [line("انتهى", done), line("يعمل الآن", running), line("محجوب", blocked),
          line("التالي", next), line("الدليل", ev)].join("\n");
}

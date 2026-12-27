// Telegram adapter for Mute 1:1 — original local slice, synthetic only.
// Translates Telegram-shaped updates <-> canonical envelope ONLY.
// All policy (identity, gates, memory, idempotency, live) is ChannelCore.
// No bot token, no network, no real account in this slice.
import { ChannelCore } from "./channel-core.mjs";

// Wire limits below are DESIGN HYPOTHESES to verify against official
// Telegram docs at linking time (Ansy approval first); fail-closed above.
export const TG = {
  textChunk: 4096,        // hypothesis: max chars per text message
  captionChunk: 1024,     // hypothesis: max caption chars
  callbackDataMax: 64,    // hypothesis: max bytes in callback_data
  buttonLabelMax: 32,
};

// --- Inbound: Telegram update -> canonical envelope ---
// Handles: text, voice, audio, photo (largest size), document, video,
// sticker, reply_to_message (quoted), forward_origin (data only),
// callback_query (approval / control buttons).
export function telegramToEnvelope(update = {}) {
  const cb = update.callback_query;
  if (cb) {
    const parsed = decodeCallback(cb.data);
    return {
      messageId: `cb:${cb.id}`, chatId: String(cb.message?.chat?.id ?? ""),
      chatType: cb.message?.chat?.type || "private",
      senderId: String(cb.from?.id ?? ""), text: "",
      quoted: cb.message?.message_id ? { messageId: String(cb.message.message_id) } : null,
      callback: parsed, // {kind:'approval'|'control', ...} or null if malformed
    };
  }
  const m = update.message || update.edited_message;
  if (!m) return null;
  const env = {
    messageId: String(m.message_id), chatId: String(m.chat?.id ?? ""),
    chatType: m.chat?.type || "unknown", senderId: String(m.from?.id ?? ""),
    text: m.text || m.caption || "",
    quoted: m.reply_to_message
      ? { messageId: String(m.reply_to_message.message_id) } : null,
    forwarded: Boolean(m.forward_origin || m.forward_from),
  };
  // Media descriptors carry size+sha256 from the download step (synthetic
  // here). Adapter never invents a hash: missing hash -> core rejects.
  if (m.voice) env.media = media("voice", m.voice, "voice.ogg");
  else if (m.audio) env.media = media("audio", m.audio, m.audio.file_name || "audio");
  else if (m.photo?.length) {
    const largest = [...m.photo].sort((a, b) => (b.file_size || 0) - (a.file_size || 0))[0];
    env.media = media("image", largest, "photo.jpg");
  } else if (m.document) env.media = media("document", m.document, m.document.file_name || "file");
  else if (m.video) env.media = media("video", m.video, m.video.file_name || "video.mp4");
  else if (m.sticker) env.media = media("sticker", m.sticker, "sticker.webp");
  return env;
}
function media(kind, f, filename) {
  return { kind, filename, sizeBytes: f.file_size, sha256: f._sha256,
           durationSec: f.duration ?? null, fileId: f.file_id ?? null };
}

// --- Approval / control buttons (inline keyboard) ---
// callback_data is tiny: encode only a short approval ref + decision.
// The full payload stays server-side, bound by fingerprint in the core;
// a button press can never smuggle a changed payload.
export function encodeCallback(ref, decision) {
  const data = `a:${ref}:${decision === "approve" ? "y" : "n"}`;
  if (Buffer.byteLength(data) > TG.callbackDataMax) throw new Error("callback_data too long");
  return data;
}
export function encodeControl(action) {           // stop|take|give|live|status
  if (!["stop", "take", "give", "live", "status"].includes(action))
    throw new Error("unknown control action");
  return `c:${action}`;
}
export function decodeCallback(data = "") {
  const a = /^a:([A-Za-z0-9_-]{1,40}):([yn])$/.exec(data);
  if (a) return { kind: "approval", ref: a[1], decision: a[2] === "y" ? "approve" : "reject" };
  const c = /^c:(stop|take|give|live|status)$/.exec(data);
  if (c) return { kind: "control", action: c[1] };
  return null; // malformed/forged button data -> core treats as no callback
}
export function approvalKeyboard(ref) {
  return [[
    { text: "وافق", callback_data: encodeCallback(ref, "approve") },
    { text: "ارفض", callback_data: encodeCallback(ref, "reject") },
  ], [
    { text: "امسك التحكم", callback_data: encodeControl("take") },
    { text: "أوقف", callback_data: encodeControl("stop") },
  ]];
}
export function controlKeyboard() {
  return [[
    { text: "ورّيني لايف", callback_data: encodeControl("live") },
    { text: "الحالة", callback_data: encodeControl("status") },
  ], [
    { text: "امسك التحكم", callback_data: encodeControl("take") },
    { text: "رجّع التحكم", callback_data: encodeControl("give") },
    { text: "أوقف", callback_data: encodeControl("stop") },
  ]];
}

// Short refs: approval UUIDs are too long for comfort in callback_data,
// so the adapter keeps a ref->approvalId map (per process; rebuilt on
// restart, pending approvals then expire safely instead of misfiring).
export class RefMap {
  constructor() { this.byRef = new Map(); this.seq = 0; }
  put(id) { const ref = `r${(++this.seq).toString(36)}`; this.byRef.set(ref, id); return ref; }
  get(ref) { return this.byRef.get(ref) || null; }
}

// --- Outbound: canonical payload -> Telegram send plan ---
// Text chunked, attachment sent as a real document/photo/voice with the
// size+sha256 caption from the core; quoted reply preserved. A plan with
// no attachment and a bare path never reaches here (core rejects it).
export function telegramSendPlan(payload) {
  const plan = [];
  const reply = payload.quotedMessageId
    ? { reply_to_message_id: Number(payload.quotedMessageId) || payload.quotedMessageId } : {};
  if (payload.attachment) {
    const kind = payload.attachment.kind;
    const method = kind === "image" ? "sendPhoto"
      : kind === "voice" ? "sendVoice"
      : kind === "video" ? "sendVideo" : "sendDocument";
    plan.push({ method, chat_id: payload.chatId, ...reply,
                file: { name: payload.attachment.name,
                        sizeBytes: payload.attachment.sizeBytes,
                        sha256: payload.attachment.sha256 },
                caption: payload.text.slice(0, TG.captionChunk) });
    const rest = payload.text.slice(TG.captionChunk);
    for (const chunk of chunkText(rest)) plan.push({ method: "sendMessage", chat_id: payload.chatId, text: chunk });
  } else {
    for (const chunk of chunkText(payload.text))
      plan.push({ method: "sendMessage", chat_id: payload.chatId, ...reply, text: chunk });
  }
  return plan;
}
export function chunkText(text = "", size = TG.textChunk) {
  const chunks = [];
  let rest = String(text);
  while (rest.length > size) {
    let cut = rest.lastIndexOf("\n", size);
    if (cut < size * 0.5) cut = size;
    chunks.push(rest.slice(0, cut)); rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest) chunks.push(rest);
  return chunks;
}

// --- Wired channel: core + adapter glue (execution/live/approvals) ---
export class TelegramChannel {
  constructor({ ownerId, ownerChatId, transport, now = () => Date.now() }) {
    this.core = new ChannelCore({
      channel: "telegram", transport, now,
      tenants: new Map([["ansy", { ownerId: String(ownerId), chatId: String(ownerChatId) }]]),
    });
    this.refs = new RefMap();
    this.now = now;
  }
  ingestUpdate(update) {
    const env = telegramToEnvelope(update);
    if (!env) return { accepted: false, reason: "unsupported_update" };
    const r = this.core.ingest(env);
    if (!r.accepted || !r.instructive) return r;
    // Owner button presses drive approvals / live control through the core.
    if (r.callback?.kind === "approval") {
      const id = this.refs.get(r.callback.ref);
      r.approval = id ? this.core.approvals.decide(id, r.callback.decision === "approve")
                      : { ok: false, reason: "unknown_ref_expired" };
    } else if (r.callback?.kind === "control") {
      r.control = this.control(r.callback.action);
    } else if (["stop", "take_control", "give_back", "show_live", "status"].includes(r.intent.intent)) {
      r.control = this.control({ stop: "stop", take_control: "take", give_back: "give",
                                 show_live: "live", status: "status" }[r.intent.intent]);
    }
    return r;
  }
  control(action) {
    const live = this.core.live;
    if (action === "stop") return live.stop();
    if (action === "take") return live.takeControl();
    if (action === "give") return live.giveBack();
    if (action === "live") return live.startLive({ surface: "telegram+white-page", ttlMs: 30 * 60_000 });
    if (action === "status") return live.snapshot();
    return { ok: false, reason: "unknown_control" };
  }
  // Request approval -> message plan with buttons (tier 1 needs no card).
  requestApproval(actions, summaryText) {
    const req = this.core.approvals.request(actions);
    if (req.auto) return { ...req, plan: null };
    const ref = this.refs.put(req.id);
    return { ...req, ref, plan: [{ method: "sendMessage",
      chat_id: this.core.tenants.get("ansy").chatId,
      text: summaryText, reply_markup: { inline_keyboard: approvalKeyboard(ref) } }] };
  }
  enqueueResult(opts) { return this.core.enqueue({ tenantId: "ansy", ...opts }); }
  async flush() { return this.core.flush(); }
  reconcile(key, delivered) { return this.core.reconcile(key, delivered); }
}

// Thin WhatsApp adapter proof: same ChannelCore, translation only.
// Exists to show Telegram and WhatsApp share ONE policy core — gates,
// memory/forget, idempotency/unknown, live control, rate/session limits
// are not duplicated per channel. Synthetic shapes, no account/network.
import { ChannelCore } from "./channel-core.mjs";

export function whatsappToEnvelope(ev = {}) {
  return {
    messageId: ev.id, chatId: ev.chatId,
    chatType: ev.isGroup ? "group" : "private",
    senderId: ev.from, text: ev.body || "",
    media: ev.media ? { kind: ev.media.kind, filename: ev.media.filename,
                        sizeBytes: ev.media.sizeBytes, sha256: ev.media.sha256 } : undefined,
    quoted: ev.quotedId ? { messageId: ev.quotedId } : null,
    forwarded: Boolean(ev.forwarded),
  };
}
export function whatsappSendPlan(payload) {
  return [{ to: payload.chatId, text: payload.text,
            quotedId: payload.quotedMessageId,
            attachment: payload.attachment || null }];
}
export class WhatsAppChannelThin {
  constructor({ ownerId, ownerChatId, transport, now = () => Date.now() }) {
    this.core = new ChannelCore({
      channel: "whatsapp", transport, now,
      tenants: new Map([["ansy", { ownerId, chatId: ownerChatId }]]),
    });
  }
  ingestEvent(ev) { return this.core.ingest(whatsappToEnvelope(ev)); }
}

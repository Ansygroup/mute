// Synthetic day simulation — no network/account/real chat.
import { createHash } from "node:crypto";
import { TelegramChannel, telegramSendPlan } from "./src/telegram.mjs";
const H = (s) => createHash("sha256").update(s).digest("hex");
const sent = [];
const ch = new TelegramChannel({ ownerId: 1001, ownerChatId: 2002,
  transport: { send: async (p) => { sent.push(p); return { ok: true, providerId: "synthetic" }; } } });
const upd = (id, text, extra = {}) => ({ message: { message_id: id,
  chat: { id: 2002, type: "private" }, from: { id: 1001 }, text, ...extra } });

console.log("1) طلب:", ch.ingestUpdate(upd(1, "سوّي التقرير ووريني لايف")).intent);
console.log("2) لايف:", ch.core.live.snapshot());
console.log("3) صوت وارد:", ch.ingestUpdate(upd(2, "", {
  voice: { file_id: "f", file_size: 2048, duration: 4, _sha256: H("voice") } })).media);
const req = ch.requestApproval([{ publish: true, label: "synthetic-post" }], "أنشر؟ (صناعي)");
console.log("4) بطاقة موافقة درجة", req.tier, "أزرار:", JSON.stringify(req.plan[0].reply_markup));
ch.enqueueResult({ text: "التقرير جاهز", quotedMessageId: "1",
  attachment: { name: "report.txt", sizeBytes: 42, sha256: H("report"), kind: "document" } });
console.log("5) إرسال:", await ch.flush());
console.log("6) خطة Telegram:", JSON.stringify(telegramSendPlan(sent[0])));
console.log("7) مسار وحده:", ch.enqueueResult({ text: "/home/ansy/report.txt" }));
console.log("8) Take Control:", ch.ingestUpdate(upd(3, "امسك التحكم")).control);
console.log("9) وقف:", ch.ingestUpdate(upd(4, "وقف")).control);

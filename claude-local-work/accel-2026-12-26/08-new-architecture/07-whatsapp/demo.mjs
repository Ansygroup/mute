// Synthetic end-to-end simulation. Fake transport, fake ids, no network.
import { WhatsAppChannel, evidenceReport, sha256 } from "./src/channel.mjs";
let calls = 0;
const transport = { async send() { calls++; return { ok: true, providerId: `p-${calls}` }; } };
const c = new WhatsAppChannel({ ownerId: "owner-1", ownerChatId: "chat-owner", transport });

console.log("inbound voice-note task:", JSON.stringify(c.ingest({
  messageId: "m1", chatId: "chat-owner", senderId: "owner-1", text: "رتب ملفات المشروع ووريني النتيجة",
  media: { mime: "audio/ogg", sizeBytes: 48210, durationSec: 9, sha256: sha256("synthetic-audio") },
})));
console.log("other chat (must reject unread):", JSON.stringify(c.ingest({
  messageId: "m2", chatId: "chat-other", senderId: "person-9", text: "hello" })));
c.memory.remember({ id: "pref-1", content: "التقارير كل ١٠ دقائق", source: "owner msg m0 (synthetic)" });
console.log("memory search:", JSON.stringify(c.memory.search("التقارير")));

const report = evidenceReport({
  done: ["شريحة 3 من 5"], running: ["شريحتان"], blocked: ["واحدة بانتظار اعتماد أنسي"],
  next: ["تجميع القرارات في بطاقة واحدة"],
  evidence: [{ label: "اختبارات القناة", source: "node --test صناعي",
               attachment: { name: "REPORT.md", sizeBytes: 2048, sha256: sha256("synthetic-report") } }],
});
console.log("--- report ---\n" + report);
c.enqueue({ text: report, quotedMessageId: "m1" });
c.enqueue({ text: report, quotedMessageId: "m1" }); // duplicate: dropped
console.log("flush:", JSON.stringify(await c.flush()), "transport calls:", calls);

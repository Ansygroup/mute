# حالة Mute في GitHub — قراءة فقط
التاريخ: 2026-12-26 حوالي 07:41 القاهرة. قارئ واحد متسلسل، لا 429، لا دفع ولا تشغيل كود.

## main الحالي
- `af489fbb4e135af2bec054f82030d21c7cc899ad` — دمج PR #1559 ‏(CodeQL workflow) بتاريخ 2026-12-26T05:31:52Z.
- قبله دمج PR #1560 ‏(OSV-Scanner workflow) عند `b61cf26c`.

## الموجود فعليًا في الكود (بحث GitHub، فهرسه عند b61cf26c)
- WhatsApp: موجود، 94 ملفًا مطابقًا. دليل: `src/providers/chat-sdk/index.ts` ‏(WhatsAppAdapter) وواجهة ربط `src/web/components/whatsapp-setup.tsx`.
- Telegram: موجود، 109 ملفات. دليل: `src/providers/chat-sdk/telegram.ts` وتفعيله في `src/server/composition.ts` بشرط channel مفعّل وallowedUserId.
- Browser: موجود، 628 ملفًا. دليل: `Dockerfile.browser` ومكونات المتصفح في src.
- Voice: موجود، 426 ملفًا. دليل: `src/frame/voice.ts` و`src/frame/shell.tsx`، وفحص CI اسمه check-voice ناجح.
- Model/cost: موجود، `model_usage` في 39 ملفًا، سجل تكلفة لكل طلب مع سقف شهري حسب `.agents/skills/mute-turns/SKILL.md`.

الوجود في الكود لا يعني أن كل حساب مربوط أو أن المخ الجديد موصول بها؛ التوصيل بالمخ الجديد هو الباقي.

## آخر PR وCI
- أحدث PRs مفتوحة محدثة: #1565 Bandit، #1562 DevSkim، #1563 njsscan، #1570 Syft، #1569 Grype — كلها workflows أمان، غير draft.
- CI ‏#1565: ‏20 فحصًا، وقت الفحص check-shard (1/3) كان in_progress والباقي الظاهر success ومنه check-voice وCodeQL وBandit. لم يُحسم أخضر كامل وقت القراءة.

## حدود
بحث الكود يعطي ملفات مطابقة لا إثبات تشغيل حي، وفهرسه عند main السابق b61cf26c لأن af489fbb دُمج قبل دقائق. لم يُفحص كل PR مفتوح ولا كل ملف.

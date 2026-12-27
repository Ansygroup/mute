# التحقق أولًا — قبل أي كتابة (2026-12-26 ~15:10 القاهرة)

قارئ GitHub واحد متسلسل عبر الموصل الرسمي، قراءة فقط، لا 429 في هذا المرور.
لم يُشغَّل كود المشروع ولم يُلمس `/dev`.

## الأساس المثبت
- `Ansygroup/mute` main = `b65b3c5b699ac8b6c4008ae4d987a0d1c9a7d07d`
  (دمج #1418، 2026-12-26 12:50:56Z = 14:50 القاهرة). فهرس بحث الكود عند نفس SHA.
- `src/server/composition.ts`: 175,550 بايت، 4,362 سطر، blob
  `991fafb071f9815558550eed9440f2aa3cdad62e` (محسوب محليًا ومطابق لما أعلنه الموصل).
- `src/server/channels.ts`: 87,781 بايت، 2,220 سطر، blob
  `c5bba4662ae07539bdfb7cba6041bf4e2be48178` (مطابق كذلك).
- `package.json` blob `ae65c3c2aac1d9c700d2cee9df1ea0dec33b8912`، Node >=24.21،
  الاختبارات `tsx --test tests/*.test.ts`.

## موجود فعلًا (لا يُبنى من جديد)
- **WhatsApp**: `createWhatsAppLinkedTransport` في
  `src/providers/chat-sdk/whatsapp.ts` (blob `0a51b2dc…`)، ويُستورد في
  composition.ts:917. بحث الكود: 4 ملفات للرمز.
- **Telegram**: 109 ملفات تذكر telegram عند هذا SHA؛ التفعيل والقنوات في
  composition (مثلًا :2620) ونقل chat-sdk. لا حاجة لباب جديد.
- **المتصفح**: 57 ملفًا لـ`agent-browser`، و`browserComputerFor` من
  container-browser (composition:117)، وخطوة المتصفح `browserStep`
  في composition:3269 تمر بفحص الثقة `trust.check` ثم موافقات
  `approvals.request` — بوابات موجودة لا تُتجاوز.
- **القنوات/الصندوق**: `ChannelOptions.submit` في channels.ts:89-100،
  وحقنه في composition:4134 `createChannels(pool, {...})` و`submit`
  في :4203 يحوّل إلى `userMessages.submit(...).turnId`.
  `inboxStep` في channels.ts:1195 داخل معاملة DB، والرد عبر outbox
  إلى `transport.post` (:1687).
- **رد بلا دور موجود أصلًا**: `saveReply` في channels.ts:398 يكتب رسالة
  مساعد + صف outbox، ومسار الأوامر في inboxStep يستعمله ثم يعلّم
  الصف `submitted`. هذه هي نقطة الرد المباشر الآمنة للنواة.
- **نموذج محلي في المشروع**: `src/providers/local-model/registry.ts`
  (Qwen3-4B في السجل) — جزئي/مختلف عن Qwen3.5-0.8B الموجود عندنا محليًا
  (`~/workspace/local-llm/models/Qwen3.5-0.8B-Q4_K_M.gguf` 532,517,120 بايت
  + mmproj 204,987,232 بايت، متحقق الهاش سابقًا).

## غير موصول (الناقص الحقيقي)
- بحث الكود عند main: `MUTE_ENGINE_SWAP` = 0، `engine-swap` = 0،
  `mute-new` = 0. **النواة الجديدة غير موصولة بأي قدر في main.**
- الشرائح المحلية جاهزة خارج المشروع: محول 31 (اختباراته 10/10 + نواة 3/3
  سابقًا)، نواة 33 Rust أصلية std صفر تبعيات (channel/ledger/hybrid/
  local_free/router/cache/index/scout/model)، وإصلاح التحديث 41 منفصل
  لا يدخل هذه الدفعة.

## PRs مفتوحة مؤثرة وملفات نشطة (أحدث 30 محدثة، 13:07Z)
- #1584 `sprint15/channels-icm` (مسودة): يعدّل `src/server/channels.ts`
  (+27/-2) — **تعارض محتمل** مع خطاف الرد المباشر؛ يلزم rebase ومراجعة.
- #1554 `muse/orchestrator-route-rebased` (مسودة): orchestrator route جديد،
  لا يلمس channels/composition — تداخل مفاهيمي فقط.
- #1542 `muse/rust-batch-anchor` (مسودة، رأس `1a19e7bc`، أساس قديم
  `e89710f6`): يضيف `native/mute-core/` (ledger/search/update بـRust) و
  `src/server/native-core.ts` — **تداخل** مع ledger/update في شريحتنا؛
  لذلك تستبعد هذه الدفعة update/swarm/evolve وتسمي النواة
  `native/mute-engine/`، ويبقى الدمج بين المسارين قرار مراجعة.
- #1543 detach قنوات: يلمس chat-sdk/whatsapp وchannels.test — لا يلمس
  ملفي هذه الدفعة مباشرة.
- #1356 تنسيق الوكلاء (مسودة) آخر تحديث 02:29Z؛ ملفات Instinct النشطة
  اليوم في approvals/turns/voice/skills (#1583-#1590) — لا نلمسها.

## الحكم
التوصيل غير موجود، ولا تعارض يمنع دفعة محلية جاهزة للمراجعة بشرط:
علم افتراضيًا مغلق، رد مباشر فقط للمسار الرخيص/المحلي عبر saveReply
الموجود، الخطر والstrong يرجعان للمسار الحالي وموافقاته، وفشل النواة
رجوع معلن. لا push/PR/merge الآن.

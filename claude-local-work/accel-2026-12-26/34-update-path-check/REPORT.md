# مسار تحديث تطبيق Mute القديم — تحقق قراءة فقط

النسخة المحلية المفحوصة: `local-full-2026-12-25/repo` عند `7afdf68` (أقدم من main الحالي). لم يُشغَّل أي كود.

## الحكم: مساران مختلفان

### 1. التحديث التلقائي داخل التطبيق → Mute
- المستودع الافتراضي `Ansygroup/mute`: `desktop/main/updates.mjs:4`
- يجلب أحدث إصدار من `https://github.com/Ansygroup/mute/releases/latest/download/...` ويشترط وسمًا بصيغة `mute-vX.Y.Z` فقط: `desktop/main/updates.mjs:109` و`:131`
- رابط التنزيل المباشر من إصدارات نفس المستودع: `desktop/main/updates.mjs:179`
- عنوان مصدر تحديث مكتوب في الحزمة لا يُقبل إلا إذا طابق مضيفًا موثوقًا مضبوطًا (`MUTE_RELEASE_BASE`، غير مضبوط اليوم فيُرفض الكل)؛ التعليق يصرّح أن مثبّتات upstream كانت تكتب webhook تابعًا لـn8n: `desktop/main/updates.mjs:143-158`، والاستدعاء في `desktop/main/main.mjs:3798`

### 2. زر «Download Mute» اليدوي → ما زال Nod ⚠️
- الدالة `openUpdateDownload` تفتح `https://nod.n8n.io/docs/get-started/install-desktop/`: `desktop/main/main.mjs:2725-2728`، ونفس الرابط في رسالة الخطأ `:2736`
- تُستدعى من: زر «Download Mute» في حوار فشل التحديث `main.mjs:2972`، وحوار فشل التثبيت عند الإغلاق `main.mjs:3292`، وقناة IPC ‏`mute:updates:download` في `main.mjs:4065`
- الاختبارات تثبّت هذا السلوك حرفيًا: `desktop/test/settings.test.mjs:9942`
- واجهة التنبيه أخطر: رابط «Download Mute» ظاهره GitHub Ansygroup/mute لكن النقر ممنوع (`preventDefault`) ويستدعي `downloadDesktopUpdate` الذي يمر بقناة IPC إلى نفس `openUpdateDownload` أي Nod: `src/web/components/desktop-update-toast.tsx:95-105`، والجسر `desktop/preload/engine.cjs:81`

## الخلاصة
التحديث التلقائي نفسه صار Mute (إصدارات Ansygroup/mute بوسوم mute-v، ومصدر n8n مرفوض افتراضيًا)، لكن زر التنزيل اليدوي عند فشل التحديث ما زال يودّي لصفحة تثبيت Nod على nod.n8n.io. هذا عيب متبقٍّ في النسخة القديمة المحلية؛ إصلاحه توجيه الزر لإصدارات Ansygroup/mute. لم يُتحقق من main الحالي مباشرة لأن النسخة المحلية أقدم منه.

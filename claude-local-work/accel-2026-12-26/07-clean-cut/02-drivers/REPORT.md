# مسار 07/02 — drivers محلية حقيقية فوق الأساس النظيف (محلي فقط)

التاريخ: 2026-12-26. توضيح أنسي المطبَّق: أنسي المستخدم الوحيد لـMute
مع Muse وInstinct — مستخدم واحد محلي، لا توافق رجعي خارجي، لا ترحيل،
لا تعدد مستأجرين؛ الأولوية سرعة/خفة/تجربته وحده، بنفس حدود الأمان.
كود أصلي جديد + نسخ حرفي للأساس النظيف، شُغِّل محليًا ببيانات صناعية
فقط. لا شبكة/مفاتيح/حسابات، لا GitHub/دفع/دمج/نشر/مال، لا لمس `/dev`
أو mounts أو مسارات نظام، ولم يُشغَّل أي كود من الريبو المُعلَّم.
الكتابة كلها داخل `~/workspace/accel-2026-12-26/07-clean-cut/02-drivers/`.

## ما بُني

- **`src/base/`** نسخ حرفي من `03-cleanbase/src` (تحقق `diff -r` نظيف):
  مخزن دائم CAS + runtime (ميزانية بسقف صلب، ذاكرة، موافقات، DAG بدليل).
- **`src/drivers/model.mjs`** — stand-in نموذج حتمي محلي (نفس المدخل =
  نفس المخرج، وحدات استعمال تقديرية معلنة، دليل بصمة). الاستبدال:
  `MUTE_MODEL_DRIVER=standin|echo` عبر env، أو حقن كائن `complete()`
  (شقّ أي driver حقيقي لاحق بقرار منفصل). env لا يقبل مسار وحدة/URL،
  وأي متغير بشكل مفتاح/توكن يُرفض: هذه الطبقة لا تأخذ مفاتيح أصلًا.
- **`src/drivers/sandbox.mjs`** — ملفات وشل مقيدة بمجلد عمل واحد:
  مسارات نسبية فقط، رفض مطلق/`..`/NUL وهروب symlink (فحص realpath
  للأصل الموجود وإعادة فحص بعد mkdir)، سقوف حجم، كتابة temp+rename.
  الشل `execFile` بلا shell string، allowlist فقط (`echo/ls/cat/wc`)،
  لا مفسرات/أدوات شبكة/حذف، أعلام مرفوضة عدا `wc -l/-c/-w`، cwd مثبت،
  env منظفة (PATH/LANG فقط، لا أسرار موروثة)، timeout وسقف مخرجات.
  بلا موافقة لكل أمر داخل الساندبوكس (قرار قائم)؛ الحد هو الحصر+allowlist.
- **`src/drivers/clock-id.mjs`** — `SystemClock`/`FakeClock` و
  `IdGenerator` (بادئة+عداد رتيب+لاحقة عشوائية أو ثابتة للاختبار)،
  كلها قابلة للحقن فالاختبارات حتمية.
- **`src/drivers/wiring.mjs`** — `createLocalStack({storePath, workDir,
  env, budgetCap})` يفتح الأساس+الdrivers ويعيد executor يربط عقد DAG
  (`model/file.write/file.read/file.list/shell/clock`) بالdrivers،
  فيسري حجز/تسوية الميزانية وقاعدة «لا دليل = ليست done» على عمل
  محلي حقيقي، والإيصالات محفوظة عبر إعادة الفتح.
- **`demo.mjs`** تشغيل فعلي صناعي: stamp→model→write→wc→read.

## الاختبارات والتشغيل — حقيقيان

Node v24.22.1، `node --test test/drivers.test.mjs`: **7/7 ناجح، 0 فاشل**
(`test-output.txt`). تغطي: ساعة/معرفات، حتمية stand-in وحدوده وتبديل
env ورفض المفاتيح والحقن، حصر الملفات وهروب `..`/المطلق/symlink
والحجم، allowlist الشل وحرفية الوسائط ورفض الأعلام وتنظيف env،
توصيل DAG كامل بميزانية ودليل يبقى بعد إعادة الفتح ورفض تكرار runId،
هروب داخل DAG = عقدة فاشلة وتابع blocked ومستقل done، وسقف ميزانية
يوقف عقدة نموذج قبل تشغيلها بصرف 0.

`node demo.mjs` (`demo-output.txt`): run `done` بالعقد الخمس،
ميزانية cap=1000 spent=34، ودليل لكل عقدة (clock/model/file-write/
shell/file-read). ملفات demo المولدة حُذفت بعد التشغيل؛ يبقى المخرج.

## الملفات (حجم وشا256)

| ملف | بايت | sha256 |
|---|---:|---|
| `src/base/store.mjs` | 5202 | `782a1b0e6fd21bb5e43d53df2bf5d6d7213e53e39f27690485abc2134591385b` |
| `src/base/runtime.mjs` | 11003 | `fa6273570e2c082cfaa87a62296e0986a566e515771363ce2f3c4b2e177cfec7` |
| `src/base/index.mjs` | 144 | `7af29799ef45817d8f0267641006c60d8bea98bb02b23779a8013aab1a9c6260` |
| `src/drivers/clock-id.mjs` | 1467 | `fd0256b357a2f1f3a391d6c0d352ad6d49abe629f5bb4cb0f509f84675cf4702` |
| `src/drivers/model.mjs` | 3713 | `189e74a8b925716767fab41c10890eb5dd96d4c65fed3f8b7c824f2e07b6ddb1` |
| `src/drivers/sandbox.mjs` | 6688 | `226c64c708eca6422845e6edfa27fe5f4f07a8c70e1987d67e6a85847ff06355` |
| `src/drivers/wiring.mjs` | 3534 | `a9909679dd86cc361b7f50a4f75b3e72bcbcb3a5b4ffe19d53d5a7a8cf6a369b` |
| `src/index.mjs` | 451 | `f6099f8298712424b681e66b03e6e4c55fe1ad7c50d06ab4f2e57f8e45149943` |
| `demo.mjs` | 1472 | `1ccb2a7127e6b38ac42201a7624c9423f90be373b8f22dbdcbad50616398cea8` |
| `test/drivers.test.mjs` | 6992 | `aefbf759b789a11694d68e6eef136b7f3b16738ad38270f8f53c245d574b95ec` |
| `test-output.txt` | 719 | `1c640f22a82fddfd1dc95c8d4e19f1173f6056ce198a1a776eee4930ef38b48b` |
| `demo-output.txt` | 455 | `04da726d6c66cca1aace01195d6b0ac9de831cd29ebff960cdae408e399e023a` |
| المجموع بدون هذا التقرير | 41840 | — |

حجم `REPORT.md` وبصمته في رسالة التسليم.

## حدود صريحة

- الـstand-in ليس نموذجًا: لا فهم ولا توليد حقيقي؛ driver حقيقي
  (محلي أو مزوّد) يحتاج قرار أنسي منفصلًا ويُحقن في نفس الشق.
- الحصر حصر مسارات+allowlist، ليس عزل نظام تشغيل (لا namespaces/
  seccomp/حاويات)؛ TOCTOU بين فحص symlink والكتابة يبقى نظريًا
  لمستخدم محلي واحد، وأوامر الشل المسموحة قرائية الطابع فقط.
- لا متصفح/STT/TTS/واجهة/توقيع/تحديث، لا قفل بين العمليات
  (كاتب واحد كما في الأساس)، ووحدات التكلفة مجردة بلا معايرة فعلية.
- لا CI ولا ربط بـmain: أي رفع لاحق دفعة `muse/*` كاملة بقرار أنسي.

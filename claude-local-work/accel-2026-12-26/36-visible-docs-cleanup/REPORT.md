# تجهيز تنظيف الوثائق الظاهرة غير القانونية — Ansygroup/mute

محلي فقط، لا دفع/دمج/نشر. الأساس main `fa56ae7ea89aa0c5c2f04c7b99a1c3b47d857ee4`. قارئ GitHub واحد متسلسل؛ ظهر 429 عند محاولة جلب AGENTS.md فتوقفت قراءات GitHub فورًا ولم تُعاد.

## اللي اتجهز فعلًا
- `README.md`: حذف سطر «started from» ورابطه، وحذف فقرة أسماء البيئة القديمة وأمر إعادة التسمية وإحالة خريطة الاسمين. الباقي الوحيد سطر الرخصة/النسب القانوني في قسم Licence، تُرك حرفيًا.
- `ARCHITECTURE.md`: حذف «started from» ورابطه. الباقي: صفر.
- العد بعد التنظيف: README ذكر قانوني واحد متعمد، ARCHITECTURE صفر.

## ملفات
- `clean/README.md` — 5359 بايت — sha256 `b5315d33ab4343be5d1d3a9e7af4ae363de8a175d9e4dd555c2dead96087ec0f`
- `clean/ARCHITECTURE.md` — 10406 بايت — sha256 `d06480b36247bd833e753b89da741711f7cd8ad4c66b688c6f62124d91498cee`
- `cleanup.diff` — 1876 بايت — sha256 `718319d9d540f098887f1986ac5c98f430d2f77b187203d84e513f4d9dd9e234`

## diff الكامل
```diff
--- orig/README.md	2026-12-26 05:09:13.441395919 +0000
+++ clean/README.md	2026-12-26 05:09:20.435437930 +0000
@@ -9,7 +9,7 @@
 workspace of its own. It takes a task in plain language, plans it, and asks for your approval
 before it sends, books, buys or changes anything on your behalf.
 
-Mute started from [Nod](https://github.com/n8n-io/nod) and it is a research preview.
+Mute is a research preview.
 
 ## Current state
 
@@ -69,9 +69,9 @@
 | `MUTE_AUTH_TOKEN`                              | Bearer token the HTTP API requires when it is set.                                               |
 | `MUTE_BROWSER_MEMORY`, `MUTE_WORKSPACE_MEMORY` | Container ceilings in Docker.                                                                    |
 
-Every setting is named `MUTE_*`. A `.env` that still uses the old `NOD_*` names keeps working: `src/server/env-namespace.mjs` publishes each old name under its new one before anything reads it, and prints one warning naming both. Compose reads the file itself, so an older `.env` needs its keys renamed once with `sed -i 's/^NOD_/MUTE_/' .env`.
+Every setting is named `MUTE_*`.
 
-The full env contract is `src/server/config.ts`; the two names are mapped in `src/server/env-namespace.mjs`.
+The full env contract is `src/server/config.ts`.
 
 ## Tests and checks
 
--- orig/ARCHITECTURE.md	2026-12-26 05:09:13.442105665 +0000
+++ clean/ARCHITECTURE.md	2026-12-26 05:09:20.435688757 +0000
@@ -6,8 +6,7 @@
 
 Mute is a personal agent that runs on your own machine. It works through a real browser and a
 workspace of its own, takes a task in plain language, and asks for approval before it sends, books,
-buys or changes anything on your behalf. It started from [Nod](https://github.com/n8n-io/nod) and it is a research
-preview.
+buys or changes anything on your behalf. It is a research preview.
 
 ## One turn, end to end
 
```

## حدود وملاحظات
- نسخة README المقروءة عبر الموصل فيها سطر `MUTE_AUTH_TOKEN` محجوب جزئيًا (`<redacted>`)؛ لذلك ملف clean/README.md ليس صالحًا للدفع كما هو، والـdiff أعلاه هو الصالح للتطبيق على الأصل.
- بسبب توقف 429 لم تُجلب في هذه الجولة بقية الوثائق الظاهرة غير القانونية المعروفة من فحص سابق: CODE_OF_CONDUCT.md (بريد قديم سطر 58)، DEFERRED-WORK.md (أسماء قديمة)، docs/README.md (روابط موقع قديم)، وAGENTS.md/CLAUDE.md (صفر سابقًا)، CONTRIBUTING.md/SECURITY.md (أجزاء رخصة/نسب). تجهيزها يحتاج جولة قراءة لاحقة بعد زوال الحد.
- مستثنى عمدًا ولم يُلمس: LICENSES/ وTHIRD-PARTY-NOTICES.md وUPSTREAM.md وdocs/upstream.md وdocs/nod-name-boundary.md وسطر نسب README وSECURITY — قانوني/نسب كود مشتق يبقى حتى يزول الكود المشتق فعليًا.
- حذف فقرة أسماء البيئة القديمة من README توثيقي فقط؛ سلوك الكود والتوافق لم يتغيرا.
- لا ادعاء أن المشروع كله نظيف؛ بحث سابق وجد الاسم في 1,478 ملفًا.

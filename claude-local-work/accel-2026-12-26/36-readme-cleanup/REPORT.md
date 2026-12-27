# تنظيف README محليًا

- المصدر: `Ansygroup/mute` README.md عند `fa56ae7e`، قراءة GitHub واحدة، بلا 429.
- الأصلي: 5,788 بايت، sha256 `5211860573685e9ac7b63bd19751d03b301aa6e53f9517efa0041cbcb11f839a`.
- الجاهز `README.md`: 5,359 بايت، sha256 `b5315d33ab4343be5d1d3a9e7af4ae363de8a175d9e4dd555c2dead96087ec0f`.
- `README.diff`: 1,237 بايت، sha256 `6af20645483291ff5b7cee7cfa73c52af9b2bdc1753b0b23a6ce9c4dcf450d67`.

انشال سطر «started from» ورابطه، وانشال ذكر متغيرات الاسم القديم وربط الاسمين من قسم الإعدادات.
الباقي الوحيد للاسم القديم سطرا القانوني/الرخصة في آخر README حرفيًا كما هما، لأن الكود المشتق ما زال في هذا المشروع وحذفهما يخالف الرخصة. كلمة Node في المتطلبات ليست الاسم القديم.
محلي فقط: لا دفع، لا دمج، لا نشر، لا حسابات، لا مال.

```diff
--- a/README.md
+++ b/README.md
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
 
```

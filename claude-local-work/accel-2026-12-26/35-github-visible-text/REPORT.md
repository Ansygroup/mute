# فحص النصوص الظاهرة في مشروع Ansygroup/mute على GitHub

قراءة فقط عبر موصل GitHub، قارئ واحد متسلسل، بتاريخ 2026-12-26. الفرع الافتراضي main عند الالتزام fa56ae7ea89aa0c5c2f04c7b99a1c3b47d857ee4 كما ظهر في روابط الملفات. لم يحدث 429، ولم تُكتب أي تغييرات في المشروع.

## الخلاصة

لا، الاسم القديم لم يُشل من مشروع GitHub الحالي، ولا القانوني/الرخصة. الوصف وحده نظيف، لكن README ووثائق الجذر وdocs فيها ذكر صريح وروابط ونسب قانوني. هذا يخص مشروع GitHub الحالي فقط، ولا ينفي أن هيكل Mute الجديد المحلي صفر.

## وصف المشروع

الوصف الظاهر: «Mute — open-source automation and personal-assistant runtime (Apache-2.0).»
لا ذكر للاسم القديم في الوصف، لكن فيه إشارة رخصة Apache-2.0. المشروع عام، غير مؤرشف، وليس fork بحسب بيانات البحث، والفرع الافتراضي main.

## README الجذري

قُرئ كاملًا: 5,788 بايت، 102 سطر.
- سطر 12: «Mute started from [Nod](https://github.com/n8n-io/nod)».
- سطر 72: أسماء البيئة القديمة NOD_* ما زالت تعمل وتُحوّل إلى MUTE_*، مع أمر sed فيه NOD_.
- سطر 96: عنوان Licence and contributions.
- سطر 98: Apache 2.0، و«Mute is a modified version of Nod (Apache 2.0, Copyright n8n GmbH)».
- سطر 99: إحالة إلى THIRD-PARTY-NOTICES.md وفيها upstream notice.
العدّ داخل README: كلمة الاسم القديم منفصلة 3، وبادئة NOD_ مرتين، وn8n مرتين.

## وثائق الجذر المقروءة كاملة

قُرئت كاملة: AGENTS.md، ARCHITECTURE.md، CLAUDE.md، CODE_OF_CONDUCT.md، CONTRIBUTING.md، DEFERRED-WORK.md، README.md، SECURITY.md، THIRD-PARTY-NOTICES.md، UPSTREAM.md، package.json. وقائمة الجذر كاملة: 53 عنصرًا، منها مجلد LICENSES ولا يوجد ملف LICENSE جذري منفرد في القائمة.

أمثلة:
- ARCHITECTURE.md سطر 9: بدأ من رابط n8n-io/nod. العدّ: الاسم منفصلًا مرتين داخل الرابط والنص، وn8n مرة.
- CODE_OF_CONDUCT.md سطر 58: بريد jan@n8n.io، وسطر 68 عنوان Attribution.
- CONTRIBUTING.md سطر 90-92: License وApache License 2.0 ورابط LICENSES/Apache-2.0.txt. وسطر 9 فيه كلمة connectors وطابقت بحث n8n جزئيًا داخل كلمة أخرى، فلا تُحسب ذكرًا حقيقيًا.
- DEFERRED-WORK.md أسطر 27-28: NOD_* alias باقٍ. أسطر 36-41: nod executable وحزم nod-linux. أسطر 63-67: أسماء مثبتات upstream القديمة. العدّ: الاسم منفصلًا 5، وNOD_ مرتين.
- SECURITY.md سطر 9: modified version of Nod وCopyright n8n GmbH وNod's maintainers.
- THIRD-PARTY-NOTICES.md أسطر 3-4 و6-7 و13-14 و20-23 و34: كود مشتق، copyright n8n GmbH، Apache License 2.0، attribution منسوخ حرفيًا، وmodified fork of n8n-io/nod. العدّ: الاسم منفصلًا 4، وn8n سبع مرات.
- UPSTREAM.md أسطر 3-4 و8 و20-23 و25-30 و34: modified version of n8n-io/nod، رابط المستودع، Apache-2.0، Copyright 2026 n8n GmbH، وحفظ الرخصة وحقوق النشر وترويسات الملفات. العدّ: الاسم منفصلًا 3، وn8n أربع مرات.
- package.json سطر 4: license Apache-2.0، وسطر 31: سكربت scripts/nod-sweep.mjs.
- AGENTS.md وCLAUDE.md: صفر للاسم القديم وn8n والقانوني بحسب نمط العدّ.

## الرخصة

مجلد LICENSES فيه 3 ملفات: Apache-2.0.txt بحجم 11,339 بايت، وONNXRuntime-MIT.txt، وWhisper-MIT.txt.
قُرئ Apache-2.0.txt كاملًا: 202 سطر، وفي سطر 190: Copyright 2026 n8n GmbH، وباقيه نص رخصة Apache القياسي وإحالاتها.

## docs

قائمة docs الجذرية قُرئت: 36 عنصرًا، منها ملف اسمه docs/nod-name-boundary.md ومجلدات assets وcapabilities وdesign وmedia وplans وpublic وsrc وtransfer وvoice.
قُرئت كاملة من docs: README.md وupstream.md وnod-name-boundary.md.
- docs/README.md سطر 3: توثيق Mute مربوط بـhttps://nod.n8n.io/docs/ وينشر إلى nod.n8n.io. أسطر 20-22: n8n brand palette وwaitlist workflow on n8n وجذر nod.n8n.io. العدّ: الاسم منفصلًا 3، وn8n خمس مرات.
- docs/upstream.md سطر 3: modified version ورابط المستودع القديم. أسطر 14 و21 و33: nod-v0.10.9 وفروع upstream/nod-<version>.
- docs/nod-name-boundary.md: 14,081 بايت، 126 سطرًا، الاسم منفصلًا 34 مرة، وn8n ست مرات. أمثلة: سطر 38 nod.n8n.io وروابط schema، سطر 40 n8n-io/nod، سطر 44 upstream Nod، سطر 60 io.n8n.nod، سطر 98 توقيع n8n GmbH.

## بحث GitHub الأوسع

بحث الكود عبر الموصل، وهو عدّ ملفات مطابقة لا عدّ مواضع:
- nod داخل المستودع: 1,478 ملفًا مطابقًا.
- n8n داخل المستودع: 148 ملفًا مطابقًا.
- nod داخل path:docs: 66 ملفًا.
- n8n داخل path:docs: 43 ملفًا.
هذه أعداد ملفات من فهرس بحث GitHub، وليست عدّ مواضع، وقد تشمل مطابقات جزئية أو ملفات مولدة/مقفلة. لا تُقارن مباشرة بعدّ المواضع المحلي السابق.

## حدود القراءة

قُرئ فعلًا: بيانات وصف المشروع من بحث المستودعات، قائمة الجذر، الوثائق الجذرية المذكورة كاملة، package.json، قائمة LICENSES، نص Apache كاملًا، قائمة docs الجذرية، وثلاثة ملفات docs كاملة، ونتائج بحث كود بأعداد الملفات وأمثلة مقتطفات.
لم تُقرأ كل ملفات المستودع ولا كل docs الفرعية ولا صفحة HTML بصريًا؛ الموصل يعطي بيانات وملفات، لا لقطة صفحة. لذلك لا ادعاء بعدّ شامل لكل موضع في المشروع من هذه الجولة وحدها. الثابت من المقروء أن الظاهر في README والوثائق ما زال فيه الاسم والروابط والقانوني.

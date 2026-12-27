# مسار 01 — قراءة سطر سطر (محلي فقط) — 2026-12-26

قراءة فقط: لا GitHub قراءة/كتابة، لا دفع/دمج/نشر/مال، لا تشغيل كود الريبو أو أدواته،
لا لمس /dev أو mounts أو system paths. الكتابة في هذا المجلد فقط.
العيوب من قراءة النص فقط، بلا تحقق تشغيلي؛ تحقق قبل الإصلاح على نسخة حديثة.

## تصحيح فرضية المهمة (مهم)

المهمة انطلقت من sprint-22: ‏1,227/3,308 = 37.09% غير شاملة، ونقاط توقف
tests/deferred-tool-approval.test.ts وevals/.../find-booking-reference.ts
وsrc/runtime/skills/correction-pipeline/README.md.
لكن محليًا توجد موجات لاحقة قرأتها كلها:

- sprint-23: ‏+120 ملفًا من نقاط التوقف نفسها = 1,347/3,308 = 40.72%.
- sprint-24 fastread: ‏1,126 ملفًا مقروءًا كاملًا (≤2,472/3,308).
- sprint-25 fastread: ‏3,281/3,308 = 99.18% authored؛ المتبقي بالضبط 27 استثناء
  generated/data جُردت ولم تُقرأ (5 منها قُرئت فعلًا ولم تُحسب).
- sprint-26 delta: authored text مكتمل على البنّ 1e44905d؛ المتبقي 27 استثناءً.

إذن لا يوجد authored غير مقروء في tests أو evals أو src/runtime لأقرأه كدفعة
جديدة؛ إعادة قراءة الـ40 التالية بعد sprint-22 كانت ستعيد قراءة sprint-23/24
وتضخّم التغطية كذبًا. الشريحة الحقيقية غير المقروءة هي استثناءات
generated/data، ومنها ملف واحد فقط داخل المسارات المطلوبة
(tests/skill-scan-baseline.json). اخترت شريحة متماسكة واحدة منها:
كل الاستثناءات النصية غير المقروءة عدا نتائج bench (13) وملفي hash-lock
لـdocker (2) — أي 7 ملفات. هذا انحراف موثّق عن مسارات المهمة لاستحالة
تنفيذها حرفيًا دون إعادة قراءة.

## النسخة المقروءة

- النسخة المحلية: ~/workspace/projects/mute/local-full-2026-12-25/repo/
  (لا fresh-main محليًا). HEAD من قراءة نصية لملف refs:
  7afdf68c72558c4afdbc96ab4df1f2c7bd0a1c50.
- هذه النسخة أقدم من بنّ sprint-26 ‏(1e44905d): ملف msg1525b.txt غير موجود
  فيها، وtests/thread.test.ts فيها 15,873 سطرًا مقابل 15,932 في الدلتا،
  وpackage.json ‏167 مقابل 169.
- مع ذلك بصمات sha256 للملفات السبعة تطابق حرفيًا سجل exceptions.txt في
  sprint-25، أي أنها النسخة نفسها التي جُردت ولم تُقرأ — لا تداخل ولا إعادة.

## ما قُرئ كاملًا سطرًا سطرًا (عدّ بأدوات: wc -l / wc -c / sha256sum)

| الملف | أسطر | بايت | sha256 |
|---|---:|---:|---|
| .claude/skills/feature-video/references/example-capture/linux/fixtures.json | 182 | 4,051 | 64f9de04c8b640c5b15bbac4ae1add987573510071ac4f3e5b47cb31130a6a79 |
| .claude/skills/feature-video/references/example-capture/linux/plan.json | 162 | 4,144 | ac4bf91dfd6e1896833a5f3f3f8a2dba0e880f7b0f16106399844ec2bb89b79d |
| .claude/skills/feature-video/references/example-capture/release/fixtures.json | 182 | 4,050 | b0ce38e2a78c0b8f58fc2fe1a68924a0d8ad8c2a3a611184d30887b297df73ee |
| .claude/skills/feature-video/references/example-capture/release/plan.json | 255 | 6,102 | 8857bfbddb2a240008d0eada8e37766952ea607b3da6849c086d46140e2924a7 |
| src/server/trust-jev-model.json | 353 | 96,076 | 6b82676a729fbaaed5baaabae64585ccc405dfe1288713ac730a7626f43216e1 |
| src/shared/api-anything-read-set.json | 811 | 17,588 | 0332093a292a5719f2ad603ed5766fcf722f237a232b5996006d9fa04c5e9dfd |
| tests/skill-scan-baseline.json | 92 | 2,044 | 016a1671c647fee3410f7af2169dc8106c59e239adce7484257118374a38790f |
| **المجموع** | **2,037** | **134,055** | 7 ملفات، كلها كاملة |

القائمة الصريحة في files-read.txt بجانب هذا التقرير.

## العيوب الحقيقية (ملف:سطر؛ مؤكد من النص ما لم يُذكر استنتاج)

### tests/skill-scan-baseline.json — خط أساس بالعدد فقط
1. الملف كله (92 سطرًا) أعداد فقط: 90 مهارة، مجموع 1,143 نتيجة مسح مقبولة
   كخط أساس، بلا هوية نتيجة ولا سبب ولا تاريخ ولا مالك. أعلىها
   remote-mcp:63 ‏(سطر 63)، minion-orchestrator:53 ‏(56)، maintain:51 ‏(50)،
   conversation-archive:47 ‏(27). استنتاج: تبديل نتائج بأخرى بنفس العدد
   يمرّ؛ ورفع العدد يشرعن أي تدهور. (يوافق ملاحظة sprint-25؛ الآن مؤكد
   بقراءة الملف نفسه.)

### src/server/trust-jev-model.json — نموذج ثقة بلا مصدر
2. 45 خاصية (أسطر 3-47)، base سطر 49، threshold ‏0.20324642956256866 سطر 50،
   و300 شجرة (من سطر 51) كصفوف أرقام مجردة، بلا أي بيانات مصدر: لا نسخة
   نموذج، لا تاريخ تدريب، لا بيانات معايرة/دقة، لا تعريف خصائص داخل الملف.
   لا يمكن مراجعة قرار ثقة أو إعادة إنتاج النموذج من هذا الملف.
3. تكرار دلالي في الخصائص: read_effect سطر 3 مقابل effect_read سطر 27،
   وlasting_grant سطر 8 مقابل standing_grant سطر 9 مع source_standing
   سطر 40 — حدودها غير معرّفة هنا، والخلط بينها يغيّر القرار بصمت.
4. لا خاصية لغة/عربية بين الـ45 خاصية (القائمة كاملة أسطر 3-47): قرارات
   الثقة على نص عربي تعتمد خصائص عامة فقط — فجوة قياس لا دليل تغطية.
5. استنتاج: الربط بفهرس الخاصية فقط؛ إعادة ترتيب قائمة features أو حذف
   واحدة يبدّل معنى كل شجرة دون أي فحص داخل الملف (لا بصمة/نسخة للربط).

### src/shared/api-anything-read-set.json — مجموعة قراءة بالاسم فقط
6. 114 موقعًا، وكل ما يعرّفها package/version ‏0.5.0 (سطرا 2-3): لا مصدر،
   لا تاريخ توليد، لا مسارات ولا معاملات ولا نطاق مصادقة. تصنيف «قراءة»
   يعتمد اسم العملية والمضيف فقط.
7. عمليات POST مصنفة قراءة: airbnb search، ashby getJob/listJobs،
   dominos findDeliveryStore/getMenu (سطر 198)، goodreads getReviews عبر
   مضيف appsync غامض (سطر 283)، google-flights priceCalendar،
   hacker-news search/searchByDate عبر algolia (سطر 335). POST بلا حدود
   معاملات في الملف = سطح كتابة/كلفة محتمل متنكر كقراءة (استنتاج من غياب
   القيود، لا إثبات استغلال).
8. linkedin getMe سطر 428 داخل مجموعة القراءة: هوية مصادَقة تُقرأ كعملية
   عادية، ومعها instagram getProfile/getPosts (396-397) وx getProfile/
   getTweet وapi.x.com getUser (765-770) — لا تمييز في الملف بين عام
   ومصادَق/خاص.
9. workday مضيف مستأجر واحد مثبّت workday.wd5.myworkdayjobs.com سطر 760:
   أي مستأجر آخر خارج المجموعة أو يحتاج تعديل ملف مولّد يدويًا.

### example-capture (linux/release) — أمثلة مكررة وهشة
10. fixtures.json في linux وrelease متطابقان عدا سطر واحد
    (onboardingCompleted سطر 11: false مقابل true) — نسخ مكرر 182 سطرًا
    سينحرف مع أي تعديل أحادي.
11. عالم fixture متناقض داخليًا: /api/models اتصالات فارغة وselection null
    بينما /api/trust يعرض نموذج anthropic ‏claude-sonnet-5-5 (linux
    fixtures أسطر 62، 90، 134؛ يتكرر الاسم 8 مرات في المجلد)؛ ومجموع
    daily ‏11.37 مقابل spentUsd ‏12.4 وoutside فارغة؛ وweek ‏things 9 /
    actions 14 بينما المدخلان المعروضان كلفتاهما 0.04+0.11. أرقام عرض
    لا تتسق، وأي لقطة تسويقية منها تحمل ادعاءات غير متسقة.
12. linux/plan.json: خطوات eval بجافاسكربت حر (أسطر 12، 19، 26)، وانتظار
    ثابت 5000ms (أسطر 16، 105، 156)، ومحدد نص إنجليزي "Get started"
    (أسطر 26، 33): هش أمام أي تغيير نص/لغة/بطء، ولا مثال عربي/RTL في
    المجلد كله (Europe/Berlin وen-GB فقط في fixtures).

## التغطية التراكمية (حساب صريح)

- قبل هذه الدفعة (sprint-26، باتفاقية عدّ الموجات):
  authored ‏3,281/3,308 = 99.18%، والمقام المشتق مع 13 pinned-new وملف
  msg1525b.txt: مقروء 3,295/3,322، غير مقروء 27 استثناءً.
- هذه الدفعة: +7 ملفات غير متداخلة (بصماتها في سجل الاستثناءات غير
  المقروءة، و0 منها في أي paths.txt سابق).
- بعدها: authored ‏(3,281+7)/3,308 = 3,288/3,308 = 99.40%؛
  والمشتق (3,295+7)/3,322 = 3,302/3,322 = 99.40%.
- المتبقي باتفاقية العدّ: 20 ملفًا = 13 نتيجة bench + ملفا docker
  hash-lock + 5 ملفات docs مولّدة قُرئت في sprint-25 ولم تُحسب.
  غير المقروء فعلًا: 15 ملفًا فقط.
- تحفظات باقية كما هي: sprint-10 web بلا paths.txt فتداخل صغير قديم لا
  يُستبعد؛ والمقام من checklist أقدم؛ وأي commit بعد بنّ sprint-26 يحتاج
  دلتا جديدة (لا GitHub في هذا المسار فلم أتحقق من حركة main الحية).
  لا أدّعي شمولًا حيًا.

## نقطة التوقف التالية

bench/model-bench/results/cloudflare-2026-12-11-v2.json ثم بقية نتائج
bench الـ13 أبجديًا، ثم src/providers/docker/workspace-artifacts.txt و
workspace-video.txt (hash-lock، جرد فقط عادة). بعدها لا يبقى نص غير مقروء
على هذا البنّ إلا ما تحرك في main بعد 1e44905d.

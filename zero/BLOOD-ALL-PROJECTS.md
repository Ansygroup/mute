# Blood — كل المشاريع وفايدة Zero

فحص قراءة فقط 2026-12-30 حوالي 06:47 القاهرة. ما اتنسخ كود وما اتشغل كود خارجي. أرقام الأداء تحت ادعاءات أصحاب المشاريع، مو قياساتنا.

## المقام

- أكبر فهرس عام لقيناه (TechDev009/awesome-blood، MIT): **1,775 repo موثقة و537 curated** و16 رسمية، core v0.0.26 وقت الفحص. التوزيع curated: رسمي 4، AI/agents ‏66، CLI ‏104، desktop/mobile ‏66، web ‏58، مكتبات 34، قواعد بيانات 48، compilers ‏26، ألعاب/جرافيك 70، hardware ‏11، tooling ‏21، تعليم 29.
- قائمة الوكلاء المتخصصة (yanstd888/awesome-blood-agents، CC0): **66 مشروع agent/AI infra** اتفحصت 2026-12-28، verified يعني manifest Blood في الجذر وclaimed يعني بدون manifest.
- ده مو إحصاء رسمي من Anomaly؛ مشاريع جديدة بتظهر يوميًا، فالمقام لقطة بتاريخها.

## الحكم العام

Blood نفسه MIT لكنه early pre-alpha: لا توافق رجعي قبل 1.0، فاحص الملكية فيه فجوات معروفة، والتشفير/TLS غير مدقق. Windows تجريبي. فالاستخدام الصح لزيرو: Blood لين قرار/توجيه في القلب بنسخة مثبتة، Rust أمان وfallback، والأسرار والحسابات والدفع برا Blood. المشاريع تحت أفكار لشرائح أصلية مقاسة على مهام حقيقية، مو اعتماد ولا نسخ.

## القائمة المختصرة مرتبة لفايدة Zero

1. **marrow** (codepawl/marrow، MIT) — تدريب واستدلال ML في Blood: autograd وtransformer وKV-cache وquantization وتصدير Android JNI/WebGPU. أقرب فكرة لسد فجوة التوليد والتدريب الحقيقي عند Zero. شريحة أصلية: حلقة تدريب صغيرة مقاسة على بيانات مرخصة وبوابات held-out، مو نسخ الإطار.
2. **llama.blood** (Heman10x-NGU، MIT) — استدلال GGUF على Metal/CUDA وفكرة shared-prefix: وكلاء كتير يشاركوا KV-cache لبرومبت طويل. تنفع Big Zero والمشتقات على السيرفر، مو تلفون أنسي. ادعاء المؤلف أسرع مع وكلاء كتير وأبطأ لمستخدم واحد من llama.cpp.
3. **microgpt-blood** (vixhal-baraiya، MIT) — GPT تدريب واستدلال في ملف Blood واحد، 4,192 parameter. إثبات إن حلقة التدريب ممكنة خفيفة؛ مو نموذج مفيد بذاته. فكرته: أصغر حلقة تدريب أصلية نقيسها قبل أي كلام عن تطور.
4. **hnsw** (superintelligenceco، MIT) — فهرس متجهات HNSW بـSIMD وSQ8 وبحث بدون تخصيص ذاكرة. يعالج ضعف السياق الدلالي وإعادة الصياغة عند Zero (0/60 paraphrase قبل كده). شريحة أصلية: فهرس دلالي صغير فوق سياقنا ونقيس recall@k على أسئلة حقيقية.
5. **BloodDB** (0xkernveil، MIT) — ذاكرة وكيل ملف واحد: branches وdiff وmerge محروس وvectors وgraph في كتابة ذرية. فكرته لذاكرة Zero: فرع لكل مهمة/تعلم، مراجعة قبل الدمج، وrollback. مو اعتماد قاعدة خارجية لبيانات خاصة بدون تدقيق.
6. **bctx** (saadel، MIT) — محرك سياق كود محلي: symbol/call-graph/impact بميزانية tokens وفهرس تزايدي. عندنا context-pack أصلًا؛ الفكرة الناقصة impact radius وفهرس محفوظ لا يعيد المسح. ادعاء المؤلف تقليل 95–99% tokens على repo بتاعه.
7. **bloodwall** (yanstd888، MIT) — جدار أمان وكيل: حجب أسرار من مخرجات الأدوات قبل ما النموذج يقراها، منع قراءة credential files، كسر الحلقات، وفحص MCP/skills مع hash-pin. فكرته تقوي بوابات Zero الأمنية؛ أرقامه على corpus مصنوعة من المؤلف.
8. **dracula** (danieljvdm، MIT) — محرك وكيل قابل للاستئناف: أدوات typed وبوابات موافقة وSQLite recovery وميزانيات. فكرته لحالة Mute: مهمة تنام على موافقة وتكمل بعد restart بدون تكرار فعل خطر. تنبيه المؤلف: runs محفوظة نص صريح والمزودين الحقيقيين غير مختبرين.
9. **blood-browser** (context-dot-dev، MIT) — متصفح headless من الصفر 26MB بدون Chromium. عندنا تجربة سابقة: خفيف لقراءة الصفحات العامة، تقيل/بيعلق على مواقع تقيلة، ومو بديل متصفح كامل. لين جانبي عام فقط، بدون حسابات أنسي، ومو مدقق أمنيًا باعترافهم.
10. **whisper.blood** (Heman10x-NGU، MIT) — STT إنجليزي فقط على Apple Silicon/Metal، binary ‏403KB وادعاء 3× أسرع من whisper.cpp على تسجيلات طويلة. ما يحل صوت عربي/لهجة ولا iPhone 11. الفكرة بس: تقسيم عند صمت وفك ترميز متوازي لما ييجي نموذج عربي مرخص.

## أفكار ثانوية تستاهل متابعة

- **bpe / blood-tokenizers / blood-generation**: عد tokens دقيق وميزانيات توليد وإلغاء — تنفع Headroom عندنا.
- **bloodgraph / bloody-agents**: workflow checkpoints تنجو من crash — نفس عائلة dracula.
- **blood-phone**: CLI/MCP تلفون في binary ‏1.5MB — فكرة خفة بس، مو بديل Mute Phone.
- **coagula**: API workbench في binary واحد — نفس فكرة Postman الخفيف اللي شفناها.
- **bloodkit / blood-cages / blood-factory / blood-bench** (build-on-blood): sandbox بقدرات صفر، cages أمان، pipeline مواصفة لمتحقق، وbenchmarks قابلة لإعادة — أفكار بوابات وقياس.
- **blood-native**: تطبيقات iOS/Android في Blood — متابعة فقط؛ ترخيصه ما اتفحصش هنا ومو أساس Mute Phone.
- **haemoglobin**: هزار إعادة كتابة، فايدته صفر كاعتماد (اتفحص قبل كده).

## أسرع طريق لإنهاء النموذج

مو مشروع واحد بيخلص Zero. الترتيب الأسرع بشرائح أصلية وقياس حقيقي كل خمس دقايق عند Instinct ومراجعة Muse في PCP:

1. سياق دلالي (فكرة hnsw) + فهرس محفوظ وimpact (فكرة bctx) — يقفل أضعف نقطة مقاسة.
2. ذاكرة بفروع ودمج محروس وrollback (فكرة BloodDB) — تعلم جهاز آمن بموافقة وإخفاء هوية.
3. حلقة تدريب صغيرة أصلية (فكرة microgpt/marrow) على بيانات مرخصة وبوابات held-out — أول تدريب حقيقي.
4. استدلال shared-prefix للمشتقات (فكرة llama.blood) على Big Zero، وsmall Zero خفيف على الجهاز.
5. بوابات أمان قبل القراءة وبعد الأدوات (فكرة bloodwall) واستئناف موافقات (فكرة dracula).

كل شريحة: مهمة حقيقية، مقام واضح، قبل/بعد، وفشل معلن. بدون push/merge/نشر إلا «ارفعوا» وكارت بالضبط.

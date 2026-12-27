# مصادر بحث نموذج Mute الخاص — 2026-12-26

بحث قراءة فقط. كل مصدر: رابط كما رجع من البحث، تاريخ العمل، وش أخذنا منه، وهل الرقم مقاس عند مصدره أو تقدير. رخص المشاريع/البيانات لا تُعتمد من هذا الملف؛ تُراجع من ملف رخصة كل مشروع/مجموعة قبل أي استعمال فعلي.

## أوراق ومعماريات

1. **Mamba: Linear-Time Sequence Modeling with Selective State Spaces** — Gu & Dao، arXiv:2312.00752، ديسمبر 2023 (v2 مايو 2024).
   https://arxiv.org/abs/2312.00752?context=cs
   أخذنا: استدلال خطي، حالة ثابتة بلا KV cache، إنتاجية توليد حتى 5× مقابل Transformer بنفس الحجم. الرقم **مقاس عند مصدره** (GPU، نماذج حتى 2.8–3B).

2. **Bag of Tricks for Efficient Text Classification (fastText)** — Joulin et al.، Facebook AI Research، 2016.
   https://ia903102.us.archive.org/35/items/arxiv-1607.01759/1607.01759.pdf
   أخذنا: نموذج خطي بميزات n-gram مهشّشة؛ تدريب أكثر من مليار كلمة في أقل من عشر دقائق على CPU عادي متعدد الأنوية، تصنيف نصف مليون جملة بين 312K صنفًا في أقل من دقيقة. **مقاس عند مصدره**.

3. **fastText.zip: Compressing text classification models** — Joulin et al.، 2016.
   https://ar5iv.labs.arxiv.org/html/1612.03651
   أخذنا: ضغط نماذج التصنيف إلى أقل من 100kB غالبًا بخسارة دقة طفيفة، بذاكرة أقل بنحو مرتبتين. **مقاس عند مصدره**.

4. **Distilling the Knowledge in a Neural Network** — Hinton, Vinyals & Dean، arXiv:1503.02531، 2015.
   (ملخصات رجعت من البحث؛ الورقة نفسها معروفة برقمها) https://ai.noblerworks.com/papers/techniques/134-knowledge-distillation/summary/
   أخذنا: أهداف لينة بحرارة، طالب صغير يستعيد معظم فجوة المعلم. **مقاس عند مصدره** (MNIST/كلام).

5. **Switch Transformers** — Fedus, Zoph & Shazeer، arXiv:2101.03961، 2021 (JMLR 2022).
   (شرح رجع من البحث) https://intuitivepapers.ai/switch-transformers-scaling-to-trillion-parameter/
   أخذنا: فصل عدد المعاملات عن حساب كل توكن بتفعيل خبير واحد؛ الذاكرة تبقى كاملة. **مقاس عند مصدره** على مقياس ضخم.

6. **SmolVLM: Redefining small and efficient multimodal models** — Marafioti et al.، arXiv:2504.05299، أبريل 2025.
   https://arxiv.org/abs/2504.05299?context=cs
   أخذنا: أصغر نموذج 256M بأقل من 1GB ذاكرة GPU، فهم صورة وفيديو. **مقاس عند مصدره** (GPU؛ عربي غير مثبت عندنا).

## Quantization وموارد

7. **Q4_K_M مقابل غيره** — قياسات منقولة عن جداول llama.cpp الرسمية في مقالات 2026.
   https://www.runyard.dev/blog/q4-k-m-vs-q5-k-m-vs-q6-k-vs-q8-0-quantization-quality-loss
   https://leanopstech.com/blog/gguf-quantization-explained/
   أخذنا: Q4_K_M نحو 4.89 بت/وزن؛ Llama-3.1-8B من 14.96GB إلى 4.57GB وperplexity من 7.32 إلى 7.56. **مقاس عند مصدره الأصلي (llama.cpp)** ومنقول؛ لا يُعمم على نموذجنا بلا قياس.

8. **طاقة تصنيف مقابل LLM على لابتوب** — قياس مستقل، 2026-07-31.
   https://hoopdad.github.io/tokenomics/2026/07/31/energy-comparison.html
   أخذنا: قواعد CPU ‏0.374mJ/عنصر، DistilBERT على GPU ‏10.96mJ، ‏LLM ‏3B ‏13.46J لمهمة تصنيف مشاعر واحدة. **مقاس عند مصدره** (جهاز واحد، مهمة واحدة).

9. **Where Does the Energy Go? Profiling LLM Agent Inference** — arXiv، 2026.
   https://arxiv.org/pdf/2609.29707
   أخذنا: طاقة الوكيل يقودها نمو السياق وعدد التوكنات أكثر من قدرة الجهاز؛ قياس GPU وحده يفوت 41–45% من طاقة النظام. **مقاس عند مصدره** (Blackwell، نموذج 27B).

## OCR عربي

10. **Tesseract Arabic OCR tested** — قياس مستقل، نوفمبر–ديسمبر 2026.
    https://brasspage.com/tesseract-arabic/
    أخذنا: ara tessdata_best ملف 12.6MB، ‏84.0% حروف صحيحة على مسح 12 كتابًا، 1.08ث/صفحة مقابل 0.64ث للسريع. **مقاس عند مصدره**.

11. **Arabic and Cyrillic OCR: Tesseract vs EasyOCR vs API** — قياس مستقل، 2026-12-20.
    https://ai-engine.net/blog/arabic-cyrillic-ocr-python
    أخذنا: Tesseract ممتاز على مسح نظيف وينهار على صور هاتف مائلة (عربي نحو 40% كلمات). **مقاس عند مصدره**.

12. **Tesseract Data Files (رسمي)**.
    https://tesseract-ocr.github.io/tessdoc/Data-Files.html
    أخذنا: الفرق بين tessdata_fast/best وطبيعة الملفات. مرجع رسمي، لا أرقام أداء.

## بيانات عربية مرخصة (مرشحات، الرخصة تُراجع قبل الاستعمال)

13. **SinaLab NLP Resources** — جامعة بيرزيت.
    https://sina.birzeit.edu/resources/index.html
    أخذنا: موارد كثيرة موسومة CC-BY-4.0 (مدونات لهجات، Wojood/Konooz NER) وArBanking77 نوايا CC-BY-SA-4.0، وبعضها CC-BY-NC-ND. الوسم من الصفحة؛ **التحقق من ملف رخصة كل مجموعة شرط قبل الاستعمال**.

14. **Arab Dialects Dataset 20 Countries (Hugging Face)**.
    https://huggingface.co/datasets/Islam-ALnashar/arab-dialects-20-countries-3m/blob/fb142af88d47ebc1dcbab4fd0f5d9a5e1975ae3a/README.md
    أخذنا كمثال تحذيري: موسوم CC-BY-4.0 لكن عدد سجلاته المعلن غير مدقق باعتراف صفحته؛ لا يُعتمد بلا تدقيق جودة ورخصة.

## تعلم مستمر

15. **Unlocking the Power of Rehearsal in Continual Learning** — Deng et al.، ICML 2025 (arXiv:2506.00205)، عبر ملخص.
    https://en.papernotes.org/ICML2025/llm_safety/unlocking_the_power_of_rehearsal_in_continual_learning_a_theoretical_perspective/
    أخذنا: إعادة تشغيل عينات قديمة (rehearsal) تخفف النسيان الكارثي وحد النسيان يتناقص مع حجم المخزن. نظري/مقاس عند مصدره.

## لغات وهيكلة (اتجاهات لا حقائق موحدة)

16. **Rust vs Go vs Zig 2026** — مقارنات منشورة، قياسات غير موحدة المنهج.
    https://aidev.fit/en/compare/rust-go-zig-comparison.html
    https://www.derar.dev/blog/rust-vs-go-vs-zig-backend-decision-guide-2026
    أخذنا كاتجاه فقط: Rust/Zig بلا GC وبصمة أصغر، Go أسرع تطويرًا وGC، Zig قبل 1.0 ونظام بيئي صغير. أرقامها **تقديرات/قياسات أصحابها**، وحسمنا مبني على موجودنا المقاس لا عليها.

## موجودنا (مقاس عندنا، 2026-12-26)

- `~/workspace/accel-2026-12-26/33-mute-new/REPORT.md` — نواة Rust، 2.3µs/رسالة، ثنائي 383,704B.
- `~/workspace/accel-2026-12-26/44-best-free-model/REPORT.md` — Qwen2.5/Qwen3.5 مقارنة ورخص.
- `~/workspace/accel-2026-12-26/45-hybrid/REPORT.md` — هجين، تسرب صفر، 76–92µs/مهمة.
- `~/workspace/accel-2026-12-26/52-qwen35-download/REPORT.md` — Qwen3.5-0.8B+mmproj قياس وصورة.
- `~/workspace/accel-2026-12-26/57-instant-reply/REPORT.md` — رد فوري قبل/بعد.
- `~/workspace/accel-2026-12-26/59-provider-registry/REPORT.md` — سجل مزودين قبل/بعد.

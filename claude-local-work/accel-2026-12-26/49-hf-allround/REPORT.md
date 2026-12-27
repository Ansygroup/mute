# أفضل نموذج شامل لMute من Hugging Face — قراءة فقط
2026-12-26. لا تنزيل/حساب/مال. السرعات المتوقعة تقدير من الحجم وقياساتنا السابقة، لا قياس جديد.

## الحكم
مافي نموذج واحد يكسب كل النواحي. الأقرب للشامل بترخيص نظيف هو **Qwen3.5** نفسه لأنه متعدد الوسائط أصلًا (صورة+نص، وبطاقة 2B تقول صور/فيديو وأدوات)، لا نص فقط كما قلنا قبل — التصحيح: النسخة النصية عندنا بلا mmproj، فإذا أضفنا mmproj يشوف ويقرأ. طبقتان:
- **دائم خفيف: Qwen3.5-0.8B Q4_K_M + mmproj** ‏(~0.53–0.63GB + ‏0.12–0.21GB)، Apache-2.0، ذاكرة ~0.9–1.3GB، سرعة متوقعة 10–14 tok/s، سياق 262K، أدوات بقالب ChatML.
- **قوي عند الطلب: Qwen3.5-2B Q4_K_M + mmproj** ‏(~1.2–1.4GB + ‏~0.64GB)، Apache-2.0، ذاكرة ~1.8–2.4GB، 5–8 tok/s متوقعة، 201 لغة/لهجة معلنة، أدوات.
- **جودة أعلى لو الذاكرة تسمح: Qwen3.5-4B Q4_K_M + mmproj** ‏(2.6–2.9GB + 0.67GB)، Apache-2.0، ذاكرة ~3.5–4.5GB، أبطأ بوضوح على CPU.

## البدائل
| النموذج | عربي | رؤية/OCR | أدوات | ترخيص | حجم Q4+mmproj | الحكم |
|---|---|---|---|---|---|---|
| Qwen3.5-0.8B | معلن ضمن 201 | نعم | نعم | Apache | ~0.7–0.84GB | الأفضل دائم |
| Qwen3.5-2B | معلن | نعم | نعم | Apache | ~1.9–2.0GB | الأفضل شامل |
| Qwen3.5-4B | معلن | نعم | نعم | Apache | ~3.3–3.6GB | جودة، ثقيل |
| LFM2.5-VL-1.6B | معلن صريح + OCR | قوي، OCRBench 41.44 | غير مثبت | LFM خاص | ~0.7GB+mmproj | رؤية سريعة، ترخيص عيب |
| Nuqta-Arabic-OCR-0.8B | OCR عربي متخصص | ممتاز للصفحات | لا | Apache | 560MB+205MB، RAM ~1.6GB | عين OCR فقط |
| SmolVLM2-2.2B | إنجليزي معلن | نعم/فيديو | GUI نسخة خاصة | Apache | 1.11GB+0.87GB | عربي ضعيف |
| Granite Vision 3.2 2B | إنجليزي | مستندات | لا | Apache | ~1.4GB+mmproj | عربي لا |
| Gemma 3 4B | 140+ لغة | نعم | محدود | Gemma Terms | 2.49GB+0.85GB | ثقيل وترخيص خاص |
| RightNow-Arabic-0.5B | عربي متخصص | لا | لا | Apache | 398MB | نص سريع فقط |

## llama.cpp
يدعم qwen35 وmmproj في البناءات الحديثة؛ محركنا b13709 أحدث من المطلوب المعلن، يبقى اختبار تحميل وصورة بعد موافقة التنزيل. الصورة تستهلك سياقًا ووقت ترميز، فلا تُرسل إلا عند الحاجة، وOCR الخفيف يبقى أسرع للصفحات النظيفة.

## التوصية
Qwen3.5-0.8B+mmproj دائم، و2B+mmproj عند الطلب، وNuqta أو Tesseract/Paddle للOCR العربي اليومي، ومزود لغير الخاص. قياس عربي/لهجة وأدوات وصورة محتجَب قبل الاعتماد؛ لا ادعاء جودة من البطاقات.

## مصادر
- https://huggingface.co/vultr/Qwen3.5-0.8B-GGUF
- https://huggingface.co/ggufvault/Qwen3.5-2B-GGUF
- https://huggingface.co/SoAIHQ/Qwen3.5-4B-GGUF/blob/main/README.md
- https://huggingface.co/unsloth/LFM2.5-VL-1.6B-GGUF/blob/main/README.md
- https://huggingface.co/SalahALHaismawi/Nuqta-Arabic-OCR-0.8B-GGUF
- https://huggingface.co/second-state/SmolVLM2-2.2B-Instruct-GGUF
- https://huggingface.co/taronaeo/Granite-Vision-3.2-2B-BE-GGUF/blob/main/README.md

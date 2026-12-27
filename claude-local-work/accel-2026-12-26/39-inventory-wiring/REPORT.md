# جرد Mute الحالي والجديد + أعلى توصيل آمن

قراءة فقط للنسخة المحلية الحالية `7afdf68` (أقدم من main الحالي، فلا ادعاء عن main اليوم) وللجديد `33-mute-new`. لا دفع/حسابات/مال، ولم يُلمس `/dev`.

## موجود في الحالي — لا يُعاد بناؤه
| المجال | الحالة | دليل |
|---|---|---|
| WhatsApp | موجود ناضج | `src/providers/chat-sdk/whatsapp.ts` ‏1,001 سطر + شاشة إعداد |
| Telegram | موجود | `src/providers/chat-sdk/telegram.ts` ‏249 سطرًا + شاشة إعداد |
| Browser | موجود | agent-browser وcontainer-browser وbrowser-neko؛ 18 ملف browser في src |
| Voice | موجود جزئيًا | local-voice وwhisper/piper؛ 8 ملفات voice و4 STT، غالبًا batch لا محادثة فورية كاملة |
| Model + usage | موجود جزئيًا | مزودون و`model_usage` في 11 ملفًا منها `ports/agent.ts` و`providers/pi/usage.ts`؛ يحتاج إعداد/مفتاح وقياس تكلفة فعلي |
| Design/UI | موجود، الجديد غير معتمد | 309 ملفات web؛ اتجاه Instinct محبوب غير معتمد كإنتاج |
| CI | موجود | 23 workflow في `.github/workflows`؛ حالة main الحالية لم تُفحص هنا |
| Device/Take Control | جزئي | بث متصفح/سطح موجود، لا دليل تحكم كامل بلابتوب أنسي؛ لا `take-control` في src |

## الجديد المحلي Rust
موجود: router/cache/index/memory/swarm/evolve/scout/update/ledger وقناة adapter stand-in، صفر تبعيات.
ناقص/غير موصول: نموذج حقيقي، إرسال WhatsApp/Telegram فعلي، browser/voice/device حقيقي، واجهة معتمدة، CI/دمج، قياس `model_usage`، إصلاح معايرة scout routing.
جزئي: الحفظ كان منفصلًا عن المحرك؛ التوجيه الأساسي يعمل ومعايرة scout مكسورة عمليًا.

## أعلى توصيل آمن أُكمل محليًا
وصلت `ledger` بمحرك الجديد في `src/channel.rs` عبر `Engine::with_ledger(path)` دون لمس WhatsApp/Telegram أو المتصفح الموجودين:
- كل رسالة تُسجل قبل المعالجة؛ التكرار بعد إعادة التشغيل يرجع `Duplicate` ولا يعيد التنفيذ.
- خطر المال/النشر يسجل `approval.proposed` مربوطًا ببصمة النص ولا يُنفذ.
- نتيجة كل رسالة تُسجل `message.outcome`.
- فشل السجل = امتناع آمن، لا تنفيذ أعمى.
- اختبار جديد `tests/wiring.rs`: موافقة ثم إعادة تشغيل ثم Duplicate، مع وجود حدثي الموافقة والنتيجة.
- كل اختبارات الحزمة: **28/28** (`cargo test --offline`)، و`target` حُذف.

## حدود صريحة
ذا توصيل محلي داخل الجديد فقط، مو ربط حسابات ولا إرسال فعلي ولا دمج إنتاج. الخطوة التالية الآمنة: محول submit خلف علم OFF على main طازج، Instinct يراجع نفس diff، CI أخضر، ودمج بكلمة أنسي.

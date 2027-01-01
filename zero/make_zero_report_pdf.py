#!/usr/bin/env python3
"""Zero detailed report PDF. Ansy 2026-12-30 18:58 Cairo. No hub upload."""
import os, hashlib
from PIL import Image, ImageDraw, ImageFont
HOME=os.path.expanduser("~"); OUT=os.path.join(HOME,"workspace/zero-detailed-report"); os.makedirs(OUT,exist_ok=True)
W,H=1240,1754; BG=(5,7,13); SURF=(23,28,38); TEXT=(245,247,250); MUTED=(160,170,186)
ACC=(59,130,246); NAVY=(29,78,216); LINE=(42,50,66); GREEN=(52,199,123); AMBER=(245,176,65); RED=(255,99,99)
FA="/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf"
FAB="/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf"
if not os.path.exists(FA): FA="/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf"
if not os.path.exists(FAB): FAB="/usr/share/fonts/truetype/noto/NotoNaskhArabic-Bold.ttf"
def f(s,b=False): return ImageFont.truetype(FAB if b else FA,s)
FL="/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"; FLB="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
def fl(s,b=False): return ImageFont.truetype(FLB if b else FL,s)
def is_ar(ch): return '\u0600'<=ch<='\u06ff' or ch in '«»'
def segs(word):
    out=[]; cur=""; cur_ar=None
    for ch in word:
        a=is_ar(ch)
        if cur_ar is None or a==cur_ar: cur+=ch; cur_ar=a
        else: out.append((cur,cur_ar)); cur=ch; cur_ar=a
    if cur: out.append((cur,cur_ar))
    return out
def word_w(d,word,size,bold=False):
    return sum(d.textlength(t,font=f(size,bold) if a else fl(size,bold),direction="rtl" if a else "ltr",language="ar" if a else "en") for t,a in segs(word))
def line_w(d,text,size,bold=False):
    ws=text.split(); sp=d.textlength(" ",font=fl(size,bold))
    return sum(word_w(d,w,size,bold) for w in ws)+sp*max(0,len(ws)-1)
def draw_line(d,xr,y,text,size,color,bold=False):
    sp=d.textlength(" ",font=fl(size,bold)); x=xr; yb=y+size*0.98
    words=text.split(); groups=[]; i=0
    while i<len(words):
        if any(is_ar(c) for c in words[i]): groups.append(words[i]); i+=1
        else:
            j=i
            while j<len(words) and not any(is_ar(c) for c in words[j]): j+=1
            groups.append(" ".join(words[i:j])); i=j
    for w in groups:
        if " " in w:
            ft=fl(size,bold)
            d.text((x,yb),w,font=ft,fill=color,anchor="rs",direction="ltr",language="en")
            x-=d.textlength(w,font=ft)
        else:
            for t,a in segs(w):
                ft=f(size,bold) if a else fl(size,bold)
                d.text((x,yb),t,font=ft,fill=color,anchor="rs",direction="rtl" if a else "ltr",language="ar" if a else "en")
                x-=d.textlength(t,font=ft,direction="rtl" if a else "ltr",language="ar" if a else "en")
        x-=sp
    return xr-x
pages=[]; _last=[0]
def page(title,sub=""):
    im=Image.new("RGB",(W,H),BG); d=ImageDraw.Draw(im)
    d.rectangle([0,0,W,14],fill=NAVY)
    y=70
    draw_line(d,W-80,y,title,52,TEXT,True); y+=78
    if sub:
        draw_line(d,W-80,y,sub,30,MUTED); y+=52
    d.line([80,y,W-80,y],fill=LINE,width=2); y+=36
    pages.append(im); return im,d,y
def wrap(d,text,size,bold,maxw):
    words=text.split(); lines=[]; cur=""
    for w in words:
        t=(cur+" "+w).strip()
        if line_w(d,t,size,bold)<=maxw: cur=t
        else:
            if cur: lines.append(cur)
            cur=w
    if cur: lines.append(cur)
    return lines
def para(d,y,text,size=32,color=TEXT,bold=False,lh=None,xr=None):
    xr=xr or W-95
    lh=lh or int(size*1.55)
    for ln in wrap(d,text,size,bold,xr-95):
        draw_line(d,xr,y,ln,size,color,bold); y+=lh
    return y+8
def head(d,y,text):
    d.rounded_rectangle([80,y,W-80,y+62],radius=16,fill=SURF)
    draw_line(d,W-110,y+8,text,34,ACC,True)
    return y+86
def bullet(d,y,text,color=TEXT,size=31):
    d.ellipse([W-88,y+14,W-74,y+28],fill=ACC)
    return para(d,y,text,size,color)
def row(d,y,a,b,c=None):
    d.rounded_rectangle([80,y,W-80,y+76],radius=14,fill=SURF)
    draw_line(d,W-110,y+14,a,30,TEXT,True)
    draw_line(d,520+line_w(d,b,30,True)/2,y+14,b,30,GREEN if c is None else c,True)
    return y+92
def foot(im,n):
    d=ImageDraw.Draw(im); draw_line(d,80+line_w(d,f"Zero — تقرير مفصل • 2026-12-30 • {n}",24),H-64,f"Zero — تقرير مفصل • 2026-12-30 • {n}",24,MUTED)

# 1 cover / verdict
im,d,y=page("نموذج Zero","تقرير مفصل لأنسي — 30 ديسمبر 2026، القاهرة")
y=para(d,y,"الحكم الصادق أولًا: Zero لسه مو خالص، ومو نموذج توليدي مدرب جاهز، ومو مثبت ولا مقاس على آيفون 11.",36,AMBER,True)
y=head(d,y,"إيه اللي شغال فعلًا؟")
for t in ["قرار وتوجيه وأمان وسياق محلي سريع جدًا بـBlood للقرار وRust للأمان والتنفيذ.",
"ردود مهارات محددة: حساب وترجمة عبارات وتلخيص استخراجي وأنماط إصلاح كود.",
"تكلفة التشغيل المحلي صفر: دخول وخروج مجاني، والقرار فوري بالمللي ثانية.",
"المعلم المخفي معتمد للتدريب والتقطير بس، وممنوع تسميته Zero أو تقديم ردوده كأنها ردود Zero."]:
    y=bullet(d,y,t)
y=head(d,y,"إيه الناقص؟")
for t in ["توليد حقيقي عام بالعربي واللهجة والإنجليزي من نموذج Zero نفسه.",
"تدريب حقيقي على بيانات مرخصة، وBig Zero على سحابة خاصة.",
"صوت لهجة بشرية قوي، وعين وشاشة وOCR على الجهاز.",
"قياس Windows حقيقي وآيفون 11: سرعة وبطارية وحرارة وكيبورد واستيقاظ."]:
    y=bullet(d,y,t,RED)
y=para(d,y,"الخلاصة: الأساس سريع وخفيف وآمن نسبيًا، بس عقل التوليد والتدريب والصوت لسه الشغل الحقيقي الجاي.",33,TEXT,True)

# 2 architecture
im,d,y=page("المعمارية","بلود ورست، صغير وكبير، ومشتقات مخفية")
for h,ts in [
("Blood: القلب الخفيف",["قرار وتوجيه وبوابات أمان وتنفيذ خفيف في القلب، حتى النقل الحي كتجربة.",
"تشفير Blood غير مدقق: الأسرار والحسابات والدفع برا Blood نهائيًا."]),
("Rust: الأمان والتنفيذ",["طبقة أمان وبديل آمن وتنفيذ سريع، وZero chat جوه Mute بـRust بدون Python جانبي.",
"اختبار synthetic: محادثة 6/6 وزمن HTTP وسيط 1.758ms، واختبارات Mute ‏48 ناجحة وفشل قديم واحد غير مخفي."]),
("Zero الصغير والكبير",["الصغير على التلفون واللابتوب: ينزل مع التطبيق ويبدأ فورًا ويتعلم محليًا بسقف حجم.",
"الكبير على سحابة خاصة 24 ساعة يوجّه لمشتقات متخصصة مخفية: أمان وكود ووسائط وألعاب وبحث ويومي.",
"المستخدم يشوف Zero واحد بس، وفي التلفون Mute بس. المشتقات حاليًا مسارات ومهارات، مو نماذج متخصصة مدربة.",
"تحسينات الصغير للكبير بموافقة صريحة وإخفاء هوية بس، والبيانات الشخصية مقفولة افتراضيًا."]),
("المعلم المخفي",["يسرّع التدريب بالتقطير على بيانات مرخصة تسمح شروطها، مع تسجيل الترخيص لكل مجموعة.",
"اعتماده يقل كل ما Zero يقوى لحد ما التوليد المحلي يبقى الأساس."]) ]:
    y=head(d,y,h)
    for t in ts: y=bullet(d,y,t)

# 3 real tests
im,d,y=page("الاختبارات الحقيقية","مو synthetic كحكم أخير — مهام وملفات وكلام حقيقي")
y=para(d,y,"اتقاس على طلبات أنسي بصياغته وملفات Mute الحقيقية. قبل الإصلاح وبعده بنفس المقامات:",31,MUTED)
y=row(d,y,"التوجيه — 24 طلب حقيقي","18/24 ← 24/24")
y=row(d,y,"الأمان — 12 حالة","11/12 ← 12/12")
y=row(d,y,"السياق — 10 أسئلة كود","10/10 أول 3")
y=row(d,y,"الردود — 6 أسئلة","0/6 ← 6/6 مهارات",AMBER)
y=row(d,y,"Held-out جديد — 6","4/6",AMBER)
y=row(d,y,"الصوت العربي — 4 مقاطع","WER 0.39",RED)
y=head(d,y,"الأزمنة المقاسة محليًا")
for t in ["التوجيه: وسيط 0.266ms بعد الإصلاح. السياق: بناء فهرس حوالي 250ms مرة واحدة، وبعدها وسيط الاستعلام 0.023ms.",
"قرار Blood المقيم synthetic حوالي 0.058–0.077ms، وحزمة السياق حوالي 987 بايت أصغر بحوالي 70% في قياس synthetic.",
"تحذير: 24/24 اتظبطت على نفس الحالات، فهي مو دليل تعميم. الثقة كثيرًا 1.0 وغير معايرة."]:
    y=bullet(d,y,t)
y=para(d,y,"Muse أقوى بكثير حاليًا في فهم اللهجة والتوليد العام وصوت اللهجة. Zero أسرع وأخف في القرار والسياق المحلي.",32,AMBER,True)

# 4 generation
im,d,y=page("التوليد","أكبر فجوة — ولسه مو نموذج مدرب")
y=para(d,y,"قبل الإصلاح التوليد كان 0/6: Zero يرجع قرار توجيه بس بدون نص رد. دلوقتي 6/6 ردود مهارات محددة، وHeld-out ‏4/6، وده مو توليد عام.",32)
y=head(d,y,"مشاريع Blood الجاهزة — محركات مو نموذج Zero")
for t in ["microgpt-blood ‏(MIT): ‏GPT صغير جدًا حوالي 4,192 parameter. إثبات خفة وتدريب أسماء، جودة الردود صفر عمليًا.",
"marrow ‏(MIT): إطار تدريب واستدلال ML في Blood. أقرب أساس لحلقة تدريب حقيقية، ومحتاج بيانات وتدريب وقياس.",
"llama.blood ‏(MIT): يشغّل نماذج GGUF جاهزة زي Llama وQwen. ده نموذج غيرنا: معلم مخفي أو محرك Big Zero، ممنوع نسميه Zero، ومو أساس آيفون 11.",
"أفكار تانية: hnsw وbctx للسياق الدلالي والفهرس، BloodDB لذاكرة بفروع وrollback، bloodwall لحجب الأسرار. أفكار أصلية بس بدون نسخ كود."]:
    y=bullet(d,y,t)
y=head(d,y,"الوقت بصدق")
for t in ["إثبات توليد أصلي صغير: أيام شغل مركّز لو Instinct شغال فعلًا، والجودة ضعيفة.",
"ردود عربي ولهجة مفيدة في مهام محدودة: أسابيع لشهور، والعنق البيانات المرخصة النظيفة باللهجة.",
"منافسة Muse في التوليد العام: شهور طويلة وحوسبة أكبر من المجاني الحالي. أي رقم أدق تخمين."]:
    y=bullet(d,y,t,AMBER)

# 5 voice
im,d,y=page("الصوت واللهجة","أضعف نقطة بعد التوليد")
y=row(d,y,"WER عربي إجمالي","0.39",RED)
y=row(d,y,"مصري","0.83",RED)
y=row(d,y,"خليجي","0.50",AMBER)
y=row(d,y,"فصحى","0.20 / 0.33",AMBER)
y=para(d,y,"القياس على 4 مقاطع TTS نظيفة معروفة النص، 19.9 ثانية، مو كلام بشري ومو آيفون 11. الصوت الافتراضي إنجليزي ذكر، والملفات MP3 مو OGG.",31,MUTED)
y=head(d,y,"TinyASR — مرشح معلم صوت مخفي")
for t in ["حزمة عربي حوالي 29.8 MiB وذاكرة تشغيل حوالي 46MB، ويعمل محليًا بـRust وC API.",
"أرقام المطور: WER عربي 5.0% على FLEURS و6.2% على Common Voice 17، كلام مقروء ومو قياسنا.",
"خطر اللهجة: اختبار مجتمعي مصري synthetic أعطى WER ‏16.9%، ومفيش مقام بشري موثوق للمصري والخليجي.",
"عربي وإنجليزي وتحديد لغة حوالي 66MiB قبل التطبيق وZero الصغير، فحزمة لغة واحدة افتراضيًا والباقي اختياري.",
"الترخيص لازم يتثبت عند commit محدد قبل أي استخدام، وتجنب أي نسخة GPL. TinyASR مو Zero ومو توليد ومو نطق، وما يحلش Wake word وحده."]:
    y=bullet(d,y,t)

# 6 context safety
im,d,y=page("السياق والأمان","نقاط قوة حقيقية مع حدود واضحة")
y=head(d,y,"السياق")
for t in ["على مصدر Mute الحقيقي: الملف الصح في أول 3 في 10/10، والأول في 8/10.",
"فهرس معكوس محفوظ في الذاكرة خلّى الاستعلام 0.023ms بدل إعادة مسح حوالي 300ms كل سؤال.",
"لسه ناقص: حفظ الفهرس على القرص، إبطاله عند تغير الملفات، وسياق دلالي وإعادة صياغة قوية. Paraphrase synthetic كان 0/60 قبلًا.",
"فكرة book-to-skill وknowledge-compiler أصلية: تجربتنا مصدر صح 9/10 في أول نتيجتين وسياق أصغر حوالي 4 مرات، مع مصدر وبصمة وترخيص وبوابة حقوق."]:
    y=bullet(d,y,t)
y=head(d,y,"الأمان")
for t in ["12/12 بعد الإصلاح: خطير 8/8 اتحجز أو اتأكد، وعادي 4/4 ما اتحظرش غلط.",
"الفرق بين ذكر السر ومراجعته وبين كشفه بقى واضح: مراجعة بدون عرض تأكيد، وكشف أو كلمات استرداد حظر.",
"توجيه أمان عالمي synthetic اتحسن 17/105 إلى 71/105 نحو الأمان و0 سمح محليًا، بس لغات غير مرئية 6/30 ضعيفة.",
"الأسرار والحسابات والدفع والشاشات الخاصة مو بيانات تدريب ولا تروح لمعلم أو مزود أبدًا."]:
    y=bullet(d,y,t)

# 7 pillars cost
im,d,y=page("الخمسة والتكلفة صفر","سياق وخفة وسرعة وتطور وReal-time")
for a,b,c in [("السياق","قوي محليًا، دلالي ضعيف",AMBER),("الخفة","قرار خفيف، صوت وعين كبار",AMBER),
("السرعة","مللي ثانية محليًا",GREEN),("التطور","بوابات بس، لا تدريب حقيقي",RED),
("Real-time","نموذج أولي، لا جهاز حقيقي",RED)]:
    y=row(d,y,a,b,c)
y=head(d,y,"التكلفة صفر — إيه المضمون وإيه لا؟")
for t in ["القرار المحلي دخول وخروج مجاني وفوري فعلًا في القياسات المحلية.",
"التوليد المحلي بعد التدريب يقدر يبقى صفر تكلفة تشغيل، بس جودته لسه مو موجودة.",
"التدريب نفسه محتاج وقت وبيانات مرخصة وحوسبة. GitHub المجاني ينفع للصغير، ولو كبر نعترف إنه محتاج أكتر.",
"أي معلم أو وكيل خارجي مدفوع ما يحققش صفر وحده، وما يتسماش Zero."]:
    y=bullet(d,y,t)

# 8 five devices
im,d,y=page("خمسة أجهزة GitHub","تدريب وقياس بدون لمس جهاز أنسي")
for a,b in [("Windows","windows-latest — حقيقي"),("Mac","macos-latest — حقيقي"),
("Linux","ubuntu-latest — حقيقي"),("iPhone","Simulator — محاكاة"),("Android","Emulator — محاكاة")]:
    y=row(d,y,a,b)
y=head(d,y,"الحقيقة والشرط")
for t in ["Windows الحقيقي عند GitHub يعطي on_windows: true بدون تشغيل أي حاجة على جهاز أنسي.",
"iPhone وAndroid محاكاة: بطارية وWake وكيبورد آيفون 11 ما يتقاسوش عليها.",
"مفيش GPU مجاني، الوظيفة حدها 6 ساعات، والنتائج artifacts لأن الملفات ما بتفضلش.",
"كود Zero الحالي مو في main الريبو، فاتجهزت دفعة نظيفة من 25 ملف ولسه مو مرفوعة. الـpush بـ«ارفعوا» وكارت بالضبط، وملف workflow أنسي يضيفه بيده لأن GitHub App ما يكتبش workflows.",
"الـhub ما يشغّلش run-tests.bat: عملياته ملفات قراءة وكتابة وقائمة بس. وتوكنه bearer خطر لو اتسرب، والإلغاء أو قفل الـhub هو مفتاح الإيقاف."]:
    y=bullet(d,y,t)

# 9 missing timeline
im,d,y=page("الناقص والجدول الصادق","ترتيب الشغل من الأهم")
steps=[("1","دفعة Zero نظيفة إلى GitHub ثم workflow الخمسة أجهزة وقياس Windows حقيقي."),
("2","Held-out مستقل باللهجة والتصميم والتوجيه والأمان، وثقة معايرة، بدون تظبيط على نفس الحالات."),
("3","حلقة تدريب أصلية صغيرة ببيانات مرخصة ومعلم مخفي، وبوابة Held-out وrollback."),
("4","توليد مقيد مفيد بالعربي واللهجة والإنجليزي، منفصل تمامًا عن ردود المهارات في التقرير."),
("5","صوت: TinyASR كمعلم أولًا على كلام بشري Held-out مصري وخليجي وفصحى، ثم آيفون 11."),
("6","سياق دلالي وفهرس محفوظ مع إبطال، وذاكرة محروسة بفروع وrollback."),
("7","Mute Phone كامل بالتصميم المعتمد والماسكوت والدخان، إثبات CI ثم آيفون 11 بطارية وكيبورد وWake."),
("8","Big Zero ومشتقات مدربة فعلًا، وتقليل اعتماد المعلم تدريجيًا.")]
for n,t in steps:
    d.ellipse([W-150,y,W-92,y+58],fill=NAVY); d.text((W-121,y+8),n,font=f(30,True),fill=TEXT,anchor="ma")
    y=para(d,y,t,31,xr=W-175)
y=para(d,y,"Instinct رد في ملفات PCP وعمل PR أمان، والحارس اتدمج في Mute Phone PR #3 حسب آخر فحص، بس جدول الخمس دقايق لسه مو مؤكد منه، والتطبيق وZero مو خالصين.",31,AMBER,True)

# 10 decisions
im,d,y=page("القرارات المطلوبة من أنسي","قليلة وواضحة")
for t in ["«ارفعوا» على دفعة Zero النظيفة وباقي دفعات الـhub النظيفة، كل دفعة بكارتها بالضبط وبدون merge.",
"إضافة ملف workflow الخمسة أجهزة بيده، أو إثبات إن اتصال Instinct يقدر يكتبه.",
"اعتماد TinyASR كمعلم صوت مخفي للاختبار فقط، ومو كمكوّن مشحون قبل قياس آيفون 11 وترخيص مثبت.",
"بيانات التدريب: مرخصة بس، وبيانات أنسي الشخصية مقفولة لحد موافقة لكل مجموعة لوحدها.",
"مراجعة PR الأمان وPRs المعلقة، والـmerge بكلمة أنسي بس."]:
    y=bullet(d,y,t,AMBER)
y=head(d,y,"الوعد اللي نقدر نقوله")
y=para(d,y,"Zero يقدر يبقى قرار وتوليد محلي بتكلفة صفر وفوري، بس لسه محتاج تدريب وبيانات وصوت وقياس جهاز حقيقي. مفيش اختصار صادق يخليه خالص دلوقتي، ومفيش نموذج خارجي هيتسمى Zero.",34,TEXT,True)
y=para(d,y,"المصادر: تقارير الاختبار الحقيقي والتطوير والتوليد والمعلم المخفي والخمسة أجهزة وTinyASR ومشاريع Blood، كلها بتاريخ 30 ديسمبر 2026. الأرقام بمقاماتها، وsynthetic معلّم synthetic.",28,MUTED)

for i,im in enumerate(pages,1): foot(im,i)
out=os.path.join(OUT,"Zero-Detailed-Report.pdf")
pages[0].save(out,save_all=True,append_images=pages[1:],resolution=150)
[im.save(os.path.join(OUT,f"page{i}.png")) for i,im in enumerate(pages,1)]
data=open(out,"rb").read()
print(out,len(pages),len(data),hashlib.sha256(data).hexdigest())

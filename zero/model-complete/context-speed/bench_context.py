#!/usr/bin/env python3
"""Held-out paraphrase bench for zero_context (synthetic, original).

Corpus: 20 clusters x 4 docs (Arabic, English, Spanish, Arabic) = 80 docs
+ 12 near-miss distractors. Queries are NOT in the docs verbatim:
  morph   Arabic clitic/suffix/diacritic forms of doc words (same roots)
  synonym in-lexicon paraphrase variant absent from the docs
  global  cross-lingual variant (FR/DE/EN) absent from the docs
  unseen  true synonym outside the lexicon -- expected to mostly miss;
          reported honestly, not tuned away
Plus 24 unrelated negative queries (false-positive check).
Baseline: old zero-context-lifetime tokenizer [a-z0-9]+ with overlap rank.
"""
import json
import re
import statistics
import time
from pathlib import Path

from zero_context import ContextIndex, tokenize, stem

# ar, en, es, ar2, morph, synonym, global, unseen
CLUSTERS = [
 ("المكتبة تحفظ الأرشيف القديم","the library keeps the old archive","la biblioteca guarda el archivo antiguo","في المكتبة أرشيف للوثائق","بالمكتبات وأرشيفها","المحفوظات","bibliotheque archiv","دار الكتب العتيقة"),
 ("السيارة تحتاج وقودا","the car needs fuel","el coche necesita combustible","سيارة حمراء في المرآب","وسيارتها","المركبة","voiture auto","العربة"),
 ("الطبيب يفحص المريض","the doctor examines the patient","el medico examina al paciente","طبيب الأسنان في العيادة","وطبيبها","الدكتور","medecin arzt","المعالج"),
 ("المدرسة تفتح صباحا","school opens in the morning","la escuela abre por la manana","مدرسة الحي كبيرة","ومدرستها","ecole","schule","دار التعليم"),
 ("الماء بارد اليوم","the water is cold today","el agua esta fria hoy","ماء النهر نظيف","الْمَاءُ الْبَارِدُ","المياه","eau wasser","السائل الشفاف"),
 ("المال في الحساب","money is in the account","el dinero esta en la cuenta","مال كثير في الخزنة","بمالها","الفلوس","argent geld","الدراهم"),
 ("الهاتف يرن الآن","the phone is ringing now","el telefono suena ahora","هاتف جديد على الطاولة","بهاتفها","الجوال","handy telephone","الجهاز المحمول"),
 ("البيت قرب النهر","the house is near the river","la casa esta cerca del rio","بيت واسع بحديقة","وبيتها","المنزل","maison haus","المسكن"),
 ("الطعام جاهز على المائدة","food is ready on the table","la comida esta lista en la mesa","طعام صحي للعائلة","بطعامها","الأكل","nourriture essen","الوجبة"),
 ("الكتاب على الرف","the book is on the shelf","el libro esta en el estante","كتاب تاريخ قديم","بكتابها","livre","buch","المجلد"),
 ("الطريق طويل إلى المدينة","the road is long to the city","la calle es larga hasta la ciudad","طريق سريع جديد","بطريقها","الشارع","rue strasse","الدرب"),
 ("السوق مزدحم صباحا","the market is crowded in the morning","el mercado esta lleno por la manana","سوق الخضار قريب","لسوقها","marche","markt","البازار"),
 ("السعر مرتفع هذا الأسبوع","the price is high this week","el precio es alto esta semana","سعر الخبز ثابت","بسعرها","الثمن","prix preis","التكلفة"),
 ("البطارية فارغة تقريبا","the battery is almost empty","la bateria esta casi vacia","بطارية الجهاز جديدة","ببطاريتها","batterie","akku","المدخرة الكهربائية"),
 ("الشاشة مضيئة في الظلام","the screen glows in the dark","la pantalla brilla en la oscuridad","شاشة كبيرة للعرض","بشاشتها","ecran","bildschirm","الواجهة الزجاجية"),
 ("الطفل يلعب في الحديقة","the child plays in the garden","el nino juega en el jardin","طفل صغير يضحك","بطفلها","الولد","enfant kind","الصبي"),
 ("الطقس مشمس اليوم","the weather is sunny today","el clima es soleado hoy","طقس بارد في الشتاء","بطقسها","الجو","meteo wetter","الأجواء"),
 ("الصورة واضحة جدا","the photo is very clear","la foto es muy clara","صورة للجبل عند الغروب","بصورتها","picture","bild","اللقطة"),
 ("الأمن مهم في الحي","security matters in the neighbourhood","la seguridad importa en el barrio","أمن المعلومات أولوية","بأمنها","الحماية","securite sicherheit","السلامة"),
 ("العمل يبدأ غدا","work starts tomorrow","el trabajo empieza manana","عمل جديد في الشركة","بعملها","الشغل","travail arbeit","المهنة"),
]
DISTRACTORS = ["المكتب مغلق اليوم","المدرس يشرح الدرس","الطبيعة جميلة في الربيع",
 "السياسة موضوع طويل","الكتبة يكتبون بسرعة","البيانات محفوظة هنا",
 "الطريقة سهلة جدا","السائق ينتظر خارجا","المستشفى قريب من هنا",
 "الحديقة خضراء واسعة","النهر يجري بهدوء","الشركة تنمو بسرعة"]
NEGATIVES = ["صاروخ إلى الفضاء","وصفة طبخ بالفرن","كرة القدم غدا","غوص في البحر",
 "تسلق الجبال العالية","عزف على العود","رسم بالألوان المائية","زراعة القمح",
 "صيد السمك فجرا","بناء جسر حديدي","رحلة إلى القمر","تعلم السباحة",
 "rocket launch schedule","baking sourdough bread","football match tonight",
 "deep sea diving","mountain climbing gear","playing the violin",
 "watercolor painting class","growing wheat fields","fishing at dawn",
 "building an iron bridge","trip to the moon","learning to swim"]
FILLER = " سجل الفريق ملاحظات خلال المراجعة الأسبوعية وحفظها في وقتها."
TIERS = ["morph", "synonym", "global", "unseen"]


def build():
    idx, docs = ContextIndex(), {}
    t0 = time.perf_counter()
    for ci, c in enumerate(CLUSTERS):
        for di in range(4):
            doc_id = f"c{ci:02d}-{di}"
            docs[doc_id] = c[di] + FILLER
            idx.add(doc_id, docs[doc_id])
    for di, text in enumerate(DISTRACTORS):
        docs[f"x{di:02d}"] = text + FILLER
        idx.add(f"x{di:02d}", docs[f"x{di:02d}"])
    return idx, docs, (time.perf_counter() - t0) * 1000


def old_search(docs, query, k=5):
    q = set(re.findall(r"[a-z0-9]+", query.lower()))
    scored = []
    for doc_id, text in docs.items():
        overlap = len(q & set(re.findall(r"[a-z0-9]+", text.lower())))
        if overlap:
            scored.append((overlap, doc_id))
    return [d for _, d in sorted(scored, reverse=True)[:k]]


def main():
    idx, docs, build_ms = build()
    results = {"corpus_docs": len(docs), "clusters": len(CLUSTERS),
               "relevant_per_query": 4, "index": idx.stats(),
               "build_ms": round(build_ms, 2), "tiers": {}}
    all_queries = []
    for ti, tier in enumerate(TIERS):
        hits = denom = returned = rel_returned = old_hits = 0
        misses = []
        for ci, c in enumerate(CLUSTERS):
            query = c[4 + ti]
            all_queries.append(query)
            relevant = {f"c{ci:02d}-{di}" for di in range(4)}
            got = [d for d, _ in idx.search(query, k=5)]
            hits += len(set(got) & relevant)
            denom += len(relevant)
            returned += len(got)
            rel_returned += len(set(got) & relevant)
            old_hits += len(set(old_search(docs, query)) & relevant)
            if len(set(got) & relevant) < 4:
                misses.append({"cluster": ci, "query": query, "got": got})
        results["tiers"][tier] = {
            "recall_at_5": f"{hits}/{denom}", "recall": round(hits / denom, 4),
            "precision_at_5": f"{rel_returned}/{returned}" if returned else "0/0",
            "precision": round(rel_returned / returned, 4) if returned else 0,
            "old_tokenizer_recall_at_5": f"{old_hits}/{denom}",
            "misses": misses}
    fp = [q for q in NEGATIVES if idx.search(q, k=5)]
    results["negatives"] = {"queries": len(NEGATIVES),
                            "false_positive_queries": len(fp), "examples": fp}
    # tokeniser zero-check across scripts
    samples = {"arabic": "المكتبة تحفظ الأرشيف", "cyrillic": "библиотека архив",
               "cjk": "图书馆档案", "hebrew": "ספרייה ארכיון",
               "devanagari": "पुस्तकालय अभिलेख", "english": "library archive"}
    results["token_counts"] = {k: {"old": len(re.findall(r"[a-z0-9]+", v.lower())),
                                   "new": len(tokenize(v)),
                                   "tokens": list(tokenize(v))}
                               for k, v in samples.items()}
    # latency: every query x30, warm
    lat = []
    for _ in range(30):
        for q in all_queries + NEGATIVES:
            t0 = time.perf_counter()
            idx.search(q, k=5)
            lat.append((time.perf_counter() - t0) * 1000)
    lat.sort()
    results["latency_ms"] = {"n": len(lat),
                             "p50": round(statistics.median(lat), 4),
                             "p95": round(lat[int(0.95 * len(lat))], 4),
                             "max": round(lat[-1], 4)}
    # stemming sanity / false-merge probes
    probes = ["المكتبة", "المكتب", "مدرسة", "مدرس", "كتاب", "كاتب", "سيارة", "سير"]
    results["stem_probes"] = {p: stem(tokenize(p)[0]) for p in probes}
    # scale probe: 5,000 docs, ~2,000-word synthetic vocab + cluster words
    import random
    rng = random.Random(7)
    vocab = [f"word{i}" for i in range(1000)] + [f"كلمة{i}" for i in range(1000)] \
        + ["مكتبة", "ارشيف", "library", "archive"]
    big = ContextIndex()
    t0 = time.perf_counter()
    for i in range(5000):
        big.add(f"d{i}", " ".join(rng.choices(vocab, k=14)))
    scale_build = (time.perf_counter() - t0) * 1000
    slat = []
    for _ in range(200):
        t0 = time.perf_counter()
        big.search("بالمكتبات وأرشيفها")
        slat.append((time.perf_counter() - t0) * 1000)
    slat.sort()
    results["scale_5000"] = {"build_ms": round(scale_build, 1),
                             "search_p50_ms": round(slat[100], 3),
                             "search_p95_ms": round(slat[190], 3),
                             "note": "synthetic vocab; common-term posting "
                                     "lists are the worst case"}
    Path(__file__).with_name("results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in results.items()
                      if k != "tiers"}, ensure_ascii=False, indent=2))
    for tier, r in results["tiers"].items():
        print(tier, r["recall_at_5"], "prec", r["precision_at_5"],
              "old", r["old_tokenizer_recall_at_5"], "misses", len(r["misses"]))


if __name__ == "__main__":
    main()

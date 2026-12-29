#!/usr/bin/env python3
"""zero_arabic_router -- original, stdlib-only, local.

Arabic normalisation + keyword intent routing for small Zero.

This is NOT a language model and does not understand Arabic. It is a
small, fast, honest first step: normalise the many ways the same Arabic
word gets typed (diacritics, tatweel, alef/ya/ta-marbuta variants,
Gulf/Egyptian dialect spellings, Arabizi-lite), match weighted keyword
evidence, and route to the same internal derivatives the rest of Zero
uses (core + security/code/media/game/research/creative/phone/data).
When the evidence is weak or ambiguous it escalates to big Zero instead
of guessing -- fail-safe, never fail-silent.

The user only ever sees one Zero; derivative names are internal.
No code, weights or text copied from anywhere; synthetic data only.
"""

import hashlib
import re
import unicodedata

__all__ = ["ArabicRouter", "route_arabic", "normalize_arabic",
           "DERIVATIVES", "ACKS"]

DERIVATIVES = ("core", "security", "code", "media", "game",
               "research", "creative", "phone", "data")

# --------------------------------------------------------------------------
# Normalisation
# --------------------------------------------------------------------------

# Diacritics (tashkeel), superscript alef, Quranic annotation marks.
_DIACRITICS = re.compile(
    "[\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8"
    "\u06ea-\u06ed]")
_TATWEEL = "\u0640"
_ARABIC_INDIC = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹",
                              "01234567890123456789")
_LETTER_MAP = str.maketrans({
    "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ٰ": "ا",   # alef variants
    "ى": "ي", "ئ": "ي",                                 # ya variants
    "ة": "ه",                                           # ta marbuta -> ha
    "ؤ": "و",                                           # hamza on waw
    "ء": "",                                            # standalone hamza
    "چ": "ج", "گ": "ك", "ڤ": "ف", "پ": "ب",             # Gulf/loan letters
})
# Letters only: Arabic punctuation (؟ ، ؛) must not stick to a word.
_TOKEN = re.compile(r"[0-9a-z\u0621-\u064a\u066e-\u06d3\u06fa-\u06fc\u06ff]+")
_ELONGATED = re.compile(r"(.)\1{2,}")          # سلاااام -> سلام, sooo -> so
_ARABIC_CHAR = re.compile(r"[\u0621-\u064a\u066e-\u06d3]")
_LATIN_CHAR = re.compile(r"[a-z]")

# Dialect spellings -> one canonical token (Gulf / Egyptian / MSA).
# Keys and values are passed through the same letter normalisation at
# load time, so they can be written naturally here.
_DIALECT_MAP_RAW = {
    # want
    "أبغى": "أبغى", "ابغا": "أبغى", "ابغي": "أبغى", "أبي": "أبغى",
    "ابا": "أبغى", "عايز": "أبغى", "عاوز": "أبغى", "عايزة": "أبغى",
    "عاوزة": "أبغى", "بدي": "أبغى", "أريد": "أبغى", "اريد": "أبغى",
    # what / how / where / why
    "شنو": "ايش", "وش": "ايش", "شو": "ايش", "إيه": "ايش", "ماذا": "ايش",
    "ازاي": "كيف", "إزاي": "كيف", "شلون": "كيف", "كيفاش": "كيف",
    "فين": "وين", "أين": "وين",
    "ليه": "ليش", "لماذا": "ليش", "علاش": "ليش",
    # now / like-this / very / because / not
    "دلوقتي": "الحين", "دحين": "الحين", "هسا": "الحين", "الآن": "الحين",
    "كده": "كذا", "هيك": "كذا",
    "أوي": "واجد", "جدا": "واجد", "جداً": "واجد",
    "علشان": "عشان", "لأجل": "عشان",
    "مش": "مو", "مب": "مو",
    # give / do / look
    "هات": "عطني", "جيب": "عطني", "اعطني": "عطني", "اديني": "عطني",
    "اعمل": "سوي", "سو": "سوي", "اعملي": "سوي", "سويلي": "سوي",
    "بص": "شوف", "انظر": "شوف", "طالع": "شوف",
    # good / fine
    "كويس": "زين", "تمام": "زين",
}


def _letters(text):
    """Letter-level normalisation only (no dialect map, no tokenising)."""
    text = unicodedata.normalize("NFKC", text or "")
    text = text.translate(_ARABIC_INDIC)
    text = _DIACRITICS.sub("", text)
    text = text.replace(_TATWEEL, "")
    text = text.translate(_LETTER_MAP)
    text = _ELONGATED.sub(r"\1", text)
    return text.lower()


def _build_dialect_map():
    out = {}
    for key, value in _DIALECT_MAP_RAW.items():
        out[_letters(key)] = _letters(value)
    return out


_DIALECT_MAP = _build_dialect_map()


def normalize_arabic(text):
    """Normalise Arabic (and Arabizi-lite) text to canonical tokens.

    >>> normalize_arabic("أَبْغَى كَلِمَةَ الْمُرُورـــ")
    'ابغي كلمه المرور'
    >>> normalize_arabic("عايز كده دلوقتي")
    'ابغي كذا الحين'
    """
    tokens = _TOKEN.findall(_letters(text))
    return " ".join(_DIALECT_MAP.get(t, t) for t in tokens)


def _strip_definite(token):
    """Strip ال and its clitic forms: للجوال -> جوال, والكود -> كود."""
    for prefix in ("وال", "بال", "كال", "فال", "لل", "ال"):
        if token.startswith(prefix) and len(token) - len(prefix) >= 2:
            return token[len(prefix):]
    return token


_SUFFIXES = ("تهما", "تهن", "تهم", "تكم", "تنا", "تها", "ته", "تي",
             "هما", "هن", "هم", "ها", "كم", "كن", "نا", "ني",
             "ات", "ين", "ون", "ان", "وا", "تم", "تن", "ه", "ي", "ت", "و")
_PREFIXES = ("وال", "بال", "كال", "فال", "لل", "ال",
             "و", "ف", "ب", "ل", "ك", "س", "ي", "ت", "ن", "ا")


def _candidates(token):
    """Light candidate forms of one token for keyword matching.

    Original + definite-article/clitic stripping + common suffixes +
    verb-prefix stripping + the ة-possessive repair (بطاريته -> بطاريه).
    Deliberately shallow: it generates guesses, it is not a stemmer.
    """
    forms = {token, _strip_definite(token)}
    # ة in construct/possessive form is typed ت: بطاريتي/بطاريته.
    for suffix in ("تنا", "تكم", "تهم", "تها", "ته", "تي"):
        if token.endswith(suffix) and len(token) - len(suffix) >= 2:
            forms.add(token[: -len(suffix)] + "ه")
    base = list(forms)
    for form in base:
        for prefix in _PREFIXES:
            if form.startswith(prefix) and len(form) - len(prefix) >= 3:
                forms.add(form[len(prefix):])
    for form in list(forms):
        for suffix in _SUFFIXES:
            if form.endswith(suffix) and len(form) - len(suffix) >= 3:
                forms.add(form[: -len(suffix)])
    return forms


# --------------------------------------------------------------------------
# Keyword evidence tables (original, hand-written for this module).
# Strong single words weigh 2.2, weak/context words 1.0, phrases 3.5.
# Arabic, Arabizi-lite and the English tech words people actually mix in.
# --------------------------------------------------------------------------

_STRONG = {
    "core": "سلام مرحبا هلا شكرا سولف دردشة دردش أتحدث اتحدث نكتة صباح مساء ازيك "
            "salam marhaba shukran adardesh".split(),
    "security": "أمان حماية اختراق مخترق تسريب تشفير تصيد احتيال ثغرة "
                "خصوصية فيروس بصمة صلاحيات كلمة-السر "
                "aman hemaya ekhtiraq tasreeb tashfeer tasayod thaghara "
                "khosousiya password phishing malware encrypt".split(),
    "code": "كود برمجة بايثون جافاسكربت سكربت دالة خوارزمية راست "
            "برنامج متغير كومبايلر "
            "code bug debug python javascript rust script dala baramja "
            "refactor compile api barmagy".split(),
    "media": "فيديو صورة صوت مقطع مونتاج تسجيل بودكاست ريلز فيلم "
             "يوتيوب كاميرا "
             "video sora sot maqta3 montaj tasgeel film youtube".split(),
    "game": "لعبة ألعاب لاعب عدو وحش مرحلة مراحل روبلوكس ماينكرافت "
            "le3ba la3eb 3adu wa7sh mar7ala roblox minecraft game".split(),
    "research": "بحث دراسة دراسات مقارنة مصادر دليل أدلة ورقة-علمية "
                "ba7th dirasa moqarana masader daleel adella research "
                "study benchmark".split(),
    "creative": "تصميم شعار بوستر ملصق قصة قصيدة ألوان هوية سيناريو "
                "she3ar poster molsaq qissa alwan tasmim design logo "
                "story poem brand".split(),
    "phone": "جوال هاتف موبايل آيفون ايفون اندرويد شاشة بطارية إشعارات "
             "إشعار سطوع مكالمة واتساب بلوتوث "
             "jawal hatef mobile mobiley iphone android shasha shashet "
             "battariya battarieto esh3arat esh3ar sotoo3".split(),
    "data": "جدول بيانات رسم-بياني إحصائيات إحصاء اكسل إكسل متوسط نسبة "
            "مخطط قاعدة-بيانات مبيعات "
            "jadwal bayanat e7sa2iyat excel motawasset mokhatat csv "
            "chart dashboard dataset".split(),
}

_WEAK = {
    "core": "حالك اسمك تقدر تسوي وشلونك ازيك عامل meen ezayak".split(),
    "security": "كلمة حساب رابط سرقة أحمي احمي a7mi hesaby link".split(),
    "code": "خطأ أصلح صلح ملف سطور فرز ترتيب khata2 sala7 file fix "
            "function error".split(),
    "media": "جودة ترجمة قص ارفع godet targama clip audio photo image".split(),
    "game": "مستوى نقاط شخصية خريطة أكسب اهزم noqat shakhsiyat level "
            "player quest enemy".split(),
    "research": "خبر تحقق اتأكد قارن ابحث دور سوق منتجين khabar qaren "
                "dawar compare survey evidence".split(),
    "creative": "اسم منتج مقهى كافيه خطوط إعلان محتوى esm montag cafe "
                "layout colour color".split(),
    "phone": "جهاز لمس تستجيب تطفي اقفل طفي جهازي device screen tap "
             "notification battery wake".split(),
    "data": "حلل احسب أرقام عدد كم نسبة-مئوية 7allel table statistics "
            "graph database".split(),
}

_PHRASES = {
    "core": ["كيف حالك", "وش اسمك", "ما اسمك", "صباح الخير",
             "مساء الخير", "يعطيك العافية", "enta meen", "انت مين"],
    "security": ["كلمة المرور", "كلمة السر", "التحقق بخطوتين",
                 "kelmet el ser", "ta7aqoq be khotweteen"],
    "code": ["خطأ برمجي", "واجهة برمجية", "khata barmagy"],
    "media": ["ترجمة مرئية", "تفريغ صوتي", "targama mar2eya",
              "tafreegh sawty"],
    "game": ["شخصية لاعب", "نقاط اللاعب", "noqat el la3eb"],
    "research": ["ورقة علمية", "تحقق من الخبر"],
    "creative": ["هوية بصرية", "اسم للمنتج", "haweya basareya"],
    "phone": ["شاشة الهاتف", "إشعارات الجوال", "اشعارات الموبايل"],
    "data": ["رسم بياني", "قاعدة بيانات", "تحليل البيانات",
             "rasm bayany"],
}

# Dialect markers (checked on the raw letter-normalised tokens, before
# the dialect map erases the evidence).
_DIALECT_MARKERS = {
    "gulf": {"ابغي", "ابغا", "ابي", "شنو", "وش", "الحين", "واجد", "زين",
             "شلون", "سولف", "ابشر", "يعطيك"},
    "egyptian": {"عايز", "عاوز", "دلوقتي", "ازاي", "كده", "اوي", "عشان",
                 "موبايل", "موبايلي", "علشان", "بتاع", "ده", "دي"},
    "msa": {"اريد", "ماذا", "اين", "لماذا", "يرجي", "فضلك", "كيفية",
            "الان", "لدي", "اذكر", "انشئ", "انشي"},
}


def _norm_word(word):
    return _DIALECT_MAP.get(_letters(word), _letters(word))


def _build_tables():
    strong, weak, phrases = {}, {}, {}
    for name, words in _STRONG.items():
        strong[name] = {_norm_word(w) for w in words}
    for name, words in _WEAK.items():
        weak[name] = {_norm_word(w) for w in words}
    for name, items in _PHRASES.items():
        phrases[name] = [
            tuple(_strip_definite(t) for t in normalize_arabic(p).split())
            for p in items]
    return strong, weak, phrases


_STRONG_N, _WEAK_N, _PHRASES_N = _build_tables()

# --------------------------------------------------------------------------
# Instant acknowledgement (Gulf Arabic). Short, varied, and never claims
# the work is done -- only that Zero has it and is starting / escalating.
# --------------------------------------------------------------------------

ACKS = {
    "core": ["هلا فيك، معك.", "تمام، أسمعك.", "أبشر، أنا هنا."],
    "security": ["تمام، أشوف موضوع الأمان الحين.",
                 "حاضر، أتحقق من الحماية أول شي.",
                 "أبشر، أراجعها لك بحذر."],
    "code": ["تمام، أشوف الكود الحين.", "حاضر، أبدأ أصلحها.",
             "أبشر، أراجع الخطأ وأرجع لك."],
    "media": ["تمام، أجهز المقطع لك.", "حاضر، أشتغل على الوسائط الحين.",
              "أبشر، أرتبها لك."],
    "game": ["تمام، نشوف اللعبة الحين.", "حاضر، أجهزها لك.",
             "أبشر، نبدأ فيها."],
    "research": ["تمام، أبحث وأقارن المصادر.", "حاضر، أجمع الأدلة الحين.",
                 "أبشر، أتحقق وأرجع لك."],
    "creative": ["تمام، أشتغل على التصميم.", "حاضر، أجهز لك فكرة.",
                 "أبشر، أرتبها بأسلوب نظيف."],
    "phone": ["تمام، أشوف الجوال الحين.", "حاضر، أتحقق من الجهاز.",
              "أبشر، أراجع الإعدادات."],
    "data": ["تمام، أرتب الأرقام لك.", "حاضر، أحلل البيانات الحين.",
             "أبشر، أجهز الجدول."],
    "escalate": ["تمام، هذي تحتاج نظر أعمق، أرفعها وأرجع لك.",
                 "حاضر، أتحقق منها بعمق قبل ما أجاوب.",
                 "أبشر، أراجعها زين وأعطيك الخلاصة."],
}


class ArabicRouter:
    """Stateful only for ack variety (avoids repeating the last ack)."""

    def __init__(self):
        self._last_ack = None
        self._counter = 0

    # -- dialect hint ---------------------------------------------------
    @staticmethod
    def dialect_hint(text):
        raw_tokens = _TOKEN.findall(_letters(text))
        arabic = sum(1 for t in raw_tokens if _ARABIC_CHAR.search(t))
        latin = sum(1 for t in raw_tokens if _LATIN_CHAR.search(t))
        if raw_tokens and latin > arabic:
            # Latin script carrying Arabic words = Arabizi-lite; plain
            # English tech words alone are just mixed, not Arabizi.
            arabizi = [t for t in raw_tokens
                       if re.search(r"[0-9]", t) and _LATIN_CHAR.search(t)]
            known = {"3ayez", "ezay", "shukran", "salam", "le3ba",
                     "ba7th", "she3ar", "jadwal", "bayanat", "jawal"}
            if arabizi or known & set(raw_tokens):
                return "arabizi"
            return "mixed_latin"
        best, best_hits = "unknown", 0
        token_set = set(raw_tokens)
        for name, markers in _DIALECT_MARKERS.items():
            hits = len(token_set & markers)
            if hits > best_hits:
                best, best_hits = name, hits
        return best

    # -- ack ------------------------------------------------------------
    def _ack(self, primary, escalate, normalized):
        pool = ACKS["escalate" if escalate else primary]
        seed = hashlib.sha256(
            (normalized + "|" + str(self._counter)).encode()).digest()
        self._counter += 1
        ack = pool[seed[0] % len(pool)]
        if ack == self._last_ack and len(pool) > 1:
            ack = pool[(seed[0] + 1) % len(pool)]
        self._last_ack = ack
        return ack

    # -- routing ----------------------------------------------------------
    def route(self, text, apply_normalisation=True):
        """Route one utterance. Returns a plain dict (JSON-safe).

        apply_normalisation=False exists only for the bench ablation:
        raw lower-cased tokens, no dialect/letter normalisation.
        """
        text = text or ""
        if apply_normalisation:
            normalized = normalize_arabic(text)
        else:
            normalized = " ".join(_TOKEN.findall(text.lower()))
        tokens = normalized.split()
        canonical = [_strip_definite(t) for t in tokens]
        token_forms = [_candidates(t) for t in tokens]

        scores = {name: 0.0 for name in DERIVATIVES}
        matched = {name: [] for name in DERIVATIVES}

        # Phrases first (strongest evidence), on definite-stripped seq.
        for name, phrases in _PHRASES_N.items():
            for phrase in phrases:
                n = len(phrase)
                for i in range(len(canonical) - n + 1):
                    if tuple(canonical[i:i + n]) == phrase:
                        scores[name] += 3.5
                        matched[name].append(" ".join(phrase))
                        break

        # Single words via candidate forms. One token scores at most
        # once per derivative per tier, so أصلح matching both أصلح and
        # صلح cannot double-count the same word.
        for name in DERIVATIVES:
            for forms in token_forms:
                strong_hits = sorted(forms & _STRONG_N[name])
                if strong_hits:
                    scores[name] += 2.2
                    matched[name].append(strong_hits[0])
                    continue
                weak_hits = sorted(forms & _WEAK_N[name])
                if weak_hits:
                    scores[name] += 1.0
                    matched[name].append(weak_hits[0])

        ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))
        primary, top = ranked[0]
        second_name, second = ranked[1]
        secondary = second_name if second >= 1.0 and second >= 0.4 * top \
            else None

        if top <= 0:
            primary, confidence = "core", 0.05
        else:
            confidence = round(top / (top + second + 0.8), 3)

        # Language mix: Arabic vs Latin letter share.
        letters = _letters(text)
        ar = len(_ARABIC_CHAR.findall(letters))
        la = len(_LATIN_CHAR.findall(letters))
        mixed = ar > 0 and la > 0 and 0.2 <= ar / (ar + la) <= 0.8

        reasons = []
        if top <= 0:
            reasons.append("no_keyword_evidence")
        if 0 < top < 2.2:
            reasons.append("only_weak_evidence")
        if confidence < 0.55:
            reasons.append("low_confidence")
        if second >= 2.2 and second >= 0.6 * top:
            reasons.append("ambiguous_between_derivatives")
        if mixed and (confidence < 0.6 or second >= 0.5 * max(top, 1)):
            reasons.append("mixed_language_ambiguity")
        if len(tokens) > 60:
            reasons.append("long_complex_request")
        escalate = bool(reasons)

        return {
            "primary": primary,
            "secondary": secondary,
            "scores": {k: round(v, 2) for k, v in scores.items() if v > 0},
            "confidence": confidence,
            "escalate_big": escalate,
            "escalation_reasons": reasons,
            "normalized": normalized,
            "dialect_hint": self.dialect_hint(text),
            "mixed_language": mixed,
            "matched": {k: v for k, v in matched.items() if v},
            "ack": self._ack(primary, escalate, normalized),
            "visible_model": "Zero",
        }


_DEFAULT = ArabicRouter()


def route_arabic(text):
    """One-shot convenience wrapper around a shared ArabicRouter."""
    return _DEFAULT.route(text)


if __name__ == "__main__":
    import json
    import sys
    print(json.dumps(route_arabic(" ".join(sys.argv[1:])),
                     ensure_ascii=False, indent=1))

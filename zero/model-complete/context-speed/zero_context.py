#!/usr/bin/env python3
"""Zero context lexical/semantic-lite retrieval (original, stdlib only).

Fixes the zero-token bug in zero-context-lifetime, whose tokenizer was
[a-z0-9]+: Arabic, Cyrillic, CJK and every non-Latin script tokenised to
nothing, so lexical overlap was always 0 and ranking fell back to recency.

This module is deliberately light (no embeddings, no model, no network):
  1. Unicode tokenisation for all scripts; CJK/kana runs also emit
     character bigrams (those scripts have no word spaces).
  2. Normalisation: NFKD + combining-mark strip (Latin accents, Arabic
     harakat), Arabic folds (ة/ه, ى/ي, إأآ/ا, ؤ/و, ئ/ي, tatweel),
     Persian/Urdu letter folds, Arabic-Indic digits -> Western digits.
  3. Light stemming: Arabic clitic/article stripping + common suffixes,
     English/Spanish/French/German suffix trimming. Conservative length
     guards keep false merges rare (measured in bench_context.py).
  4. A small original cross-lingual synonym/concept bridge: variants in
     Arabic/English/Spanish/French/German map to one concept token.
     This is curated vocabulary, NOT learned semantics; words outside it
     still miss, and the bench reports that honestly (unseen tier).
  5. Inverted index + IDF scoring, exact/stem/concept weights, and a
     bounded character-trigram fuzzy path for typos/morphology.

Drop-in: tokenize(text) -> tuple[str, ...] matches context_lifetime's
signature, so its Item.token_set / inverted index work unchanged.
"""
from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter, defaultdict

# Word chars plus combining marks as continuations, so Indic/Thai vowel
# signs do not split a word into fragments.
_TOKEN = re.compile(
    r"[^\W_](?:[^\W_]|[\u0300-\u036f\u0483-\u0489\u0591-\u05bd"
    r"\u064b-\u065f\u0670\u06d6-\u06ed\u0900-\u097f\u0e31\u0e34-\u0e3a"
    r"\u0e47-\u0e4e])*", re.UNICODE)
# Includes U+0653-065F: NFKD decomposes أ إ آ ؤ ئ into base + hamza mark,
# which must be stripped or the token splits (الأمن -> الا + من).
_AR_MARKS = re.compile(r"[\u064b-\u065f\u0640\u0670\u06d6-\u06ed]")
_FOLDS = str.maketrans({
    "ة": "ه", "ى": "ي", "إ": "ا", "أ": "ا", "آ": "ا", "ٱ": "ا",
    "ؤ": "و", "ئ": "ي", "ی": "ي", "ک": "ك", "گ": "ك", "پ": "ب",
    "چ": "ج", "ھ": "ه", "ے": "ي",
    **{chr(0x660 + i): str(i) for i in range(10)},   # ٠-٩
    **{chr(0x6F0 + i): str(i) for i in range(10)},   # ۰-۹
})


def normalize(text: str) -> str:
    t = unicodedata.normalize("NFKD", text.lower())
    # Strip only Latin/Greek combining diacritics (U+0300-036F) and Hebrew
    # points; Indic/Thai combining marks are essential letters, keep them.
    t = "".join(c for c in t if not (0x300 <= ord(c) <= 0x36F
                                     or 0x5B0 <= ord(c) <= 0x5C7))
    return _AR_MARKS.sub("", t.translate(_FOLDS))


def _is_cjk(ch: str) -> bool:
    o = ord(ch)
    return (0x4E00 <= o <= 0x9FFF or 0x3040 <= o <= 0x30FF
            or 0xAC00 <= o <= 0xD7AF)


def _expand(token: str) -> list[str]:
    """Split a token into script runs; CJK runs emit unigrams + bigrams."""
    out, run, cjk = [], "", None
    for ch in token + "\0":
        cur = _is_cjk(ch) if ch != "\0" else None
        if run and cur != cjk:
            if cjk:
                out += list(run) + [run[i:i + 2] for i in range(len(run) - 1)]
            else:
                out.append(run)
            run = ""
        if ch != "\0":
            run += ch
            cjk = cur
    return out


def tokenize(text: str) -> tuple[str, ...]:
    out: list[str] = []
    for tok in _TOKEN.findall(normalize(text)):
        out += _expand(tok)
    return tuple(out)


# ---- light stemming -------------------------------------------------------
_AR_PREFIX = ("وال", "بال", "كال", "لال", "فال", "ال")
_AR_CLITIC = ("و", "ف", "ب", "ل", "ك")  # not س: سيارة must not -> يار
# Longest first; تها/ته... cover ة surfacing as ت before a pronoun suffix
# (مدرسة + ها = مدرستها), which must stem back to مدرس.
_AR_SUFFIX = ("تهما", "تهما", "تها", "تهم", "تهن", "تنا", "هما", "كما",
              "تها", "ها", "هم", "هن", "نا", "ني", "كم", "كن", "ات",
              "ون", "ين", "ان", "تي", "ته", "تك", "ه", "ك", "ي")
_LAT_SUFFIX = ("aciones", "acion", "mente", "ando", "iendo", "ados",
               "adas", "ado", "ada", "ing", "edly", "ed", "es", "s",
               "aux", "eaux", "ungen", "heit", "keit", "ern", "en", "er")


def stem(tok: str) -> str:
    if len(tok) <= 3 or tok.isdigit():
        return tok
    if "\u0600" <= tok[0] <= "\u06FF":  # Arabic script
        t = tok
        for p in _AR_PREFIX:
            if t.startswith(p) and len(t) - len(p) >= 2:
                t = t[len(p):]
                break
        for s in _AR_SUFFIX:
            if t.endswith(s) and len(t) - len(s) >= 3:
                t = t[:-len(s)]
                break
        return t
    t = tok
    if t.endswith("ies") and len(t) > 4:
        t = t[:-3] + "y"
    else:
        for s in _LAT_SUFFIX:
            if t.endswith(s) and len(t) - len(s) >= 3:
                t = t[:-len(s)]
                break
    return t


def stem_variants(tok: str) -> set[str]:
    """Primary stem plus a clitic-stripped variant (و/ف/ب/ل/ك + word).

    Clitic stripping cannot be the primary stem: بطارية (battery) starts
    with ب naturally and must not become طارية, while ببطاريتها
    (with-her-battery) needs the strip to match. Indexing/querying both
    variants gets both, at a small false-merge cost measured in the bench.
    """
    out = {stem(tok)}
    if len(tok) >= 6 and tok[0] in _AR_CLITIC:
        out.add(stem(tok[1:]))
    return out


# ---- synonym / concept bridge (curated, original, small) ------------------
# concept -> variants (pre-normalisation spellings are fine; folded below)
_CONCEPTS = {
    "library": ["مكتبة", "library", "biblioteca", "bibliotheque", "bibliothek"],
    "archive": ["أرشيف", "محفوظات", "archive", "archivo", "archiv"],
    "car": ["سيارة", "مركبة", "car", "vehicle", "coche", "voiture", "auto"],
    "doctor": ["طبيب", "دكتور", "doctor", "medico", "medecin", "arzt"],
    "school": ["مدرسة", "school", "escuela", "ecole", "schule"],
    "water": ["ماء", "مياه", "water", "agua", "eau", "wasser"],
    "money": ["مال", "فلوس", "نقود", "money", "dinero", "argent", "geld"],
    "phone": ["هاتف", "جوال", "موبايل", "phone", "telefono", "telephone", "handy"],
    "house": ["بيت", "منزل", "دار", "house", "home", "casa", "maison", "haus"],
    "food": ["طعام", "أكل", "غذاء", "food", "comida", "nourriture", "essen"],
    "book": ["كتاب", "book", "libro", "livre", "buch"],
    "road": ["طريق", "شارع", "road", "street", "calle", "rue", "strasse"],
    "market": ["سوق", "market", "mercado", "marche", "markt"],
    "price": ["سعر", "ثمن", "price", "precio", "prix", "preis"],
    "meeting": ["اجتماع", "لقاء", "meeting", "reunion", "besprechung"],
    "report": ["تقرير", "report", "informe", "rapport", "bericht"],
    "battery": ["بطارية", "battery", "bateria", "batterie", "akku"],
    "screen": ["شاشة", "screen", "pantalla", "ecran", "bildschirm"],
    "child": ["طفل", "ولد", "child", "kid", "nino", "enfant", "kind"],
    "work": ["عمل", "شغل", "وظيفة", "work", "job", "trabajo", "travail", "arbeit"],
    "fast": ["سريع", "fast", "quick", "rapido", "rapide", "schnell"],
    "big": ["كبير", "ضخم", "big", "large", "grande", "gross"],
    "buy": ["اشتري", "شراء", "buy", "purchase", "comprar", "acheter", "kaufen"],
    "send": ["أرسل", "ابعث", "send", "enviar", "envoyer", "senden"],
    "fix": ["أصلح", "إصلاح", "fix", "repair", "reparar", "reparer"],
    "weather": ["طقس", "جو", "weather", "clima", "meteo", "wetter"],
    "train": ["قطار", "train", "tren", "zug"],
    "photo": ["صورة", "photo", "picture", "foto", "bild"],
    "message": ["رسالة", "message", "mensaje", "nachricht"],
    "security": ["أمن", "حماية", "security", "seguridad", "securite", "sicherheit"],
}
_LEXICON: dict[str, str] = {}
for _cid, _variants in _CONCEPTS.items():
    for _v in _variants:
        for _t in tokenize(_v):
            _LEXICON[stem(_t)] = _cid


STOPWORDS = frozenset("""
في من إلى على عن أن إن ما لا لم لن هو هي كان كانت يكون هذا هذه ذلك التي الذي
مع عند بعد قبل بين غير كل أي أيضا قد لقد ثم أو أم بل لكن حتى إذا لو كما
اليوم غدا الآن أمس صباحا مساء جدا كثير قليلا هنا هناك أين متى كيف لماذا
the a an and or of to in on at for with is are was were be been it its this
that these those i you he she we they my your his her our their as by from
today tomorrow yesterday now very much many here there when where how why
el la los las un una unos unas de en y o que es son con por para del al
le les des du une est sont dans sur pour avec au aux
der die das den dem ein eine und oder ist sind in im am von zu mit fur
""".split())
_STOP_FOLDED = frozenset(normalize(w) for w in STOPWORDS)


def _trigrams(tok: str) -> set[str]:
    t = f"#{tok}#"
    return {t[i:i + 3] for i in range(len(t) - 2)} if len(tok) >= 4 else set()


class ContextIndex:
    """Inverted index over exact tokens, stems, concepts, trigrams."""

    def __init__(self) -> None:
        self.docs: dict[str, str] = {}
        self._exact: dict[str, set[str]] = defaultdict(set)
        self._stem: dict[str, set[str]] = defaultdict(set)
        self._concept: dict[str, set[str]] = defaultdict(set)
        self._tri: dict[str, set[str]] = defaultdict(set)
        self._doc_stems: dict[str, set[str]] = {}
        self._doc_tri: dict[str, list[set[str]]] = {}

    def add(self, doc_id: str, text: str) -> None:
        self.docs[doc_id] = text
        stems = set()
        for tok in set(tokenize(text)) - _STOP_FOLDED:
            self._exact[tok].add(doc_id)
            s = stem(tok)
            stems.add(s)
            for v in stem_variants(tok):
                self._stem[v].add(doc_id)
            if s in _LEXICON:
                self._concept[_LEXICON[s]].add(doc_id)
            for g in _trigrams(s):
                self._tri[g].add(doc_id)
        self._doc_stems[doc_id] = stems
        self._doc_tri[doc_id] = [_trigrams(s) for s in stems]

    def _idf(self, df: int) -> float:
        return math.log(1 + len(self.docs) / max(1, df))

    def search(self, query: str, k: int = 5,
               min_score: float = 0.9) -> list[tuple[str, float]]:
        scores: Counter = Counter()
        qtoks = set(tokenize(query)) - _STOP_FOLDED
        for tok in qtoks:
            s = stem(tok)
            exact = self._exact.get(tok, set())
            for d in exact:
                scores[d] += 1.0 * self._idf(len(exact))
            stemmed = set()
            for v in stem_variants(tok):
                stemmed |= self._stem.get(v, set())
            for d in stemmed - exact:
                scores[d] += 0.85 * self._idf(len(stemmed))
            cid = next((_LEXICON[v] for v in stem_variants(tok)
                        if v in _LEXICON), None)
            if cid:
                hits = self._concept.get(cid, set())
                for d in hits - stemmed:
                    scores[d] += 0.8 * self._idf(len(hits))
            if not exact and not stemmed:  # fuzzy only when nothing matched
                grams = _trigrams(s)
                if grams:
                    cand: Counter = Counter()
                    for g in grams:
                        for d in self._tri.get(g, set()):
                            cand[d] += 1
                    for d, shared in cand.most_common(24):
                        if shared < 2:
                            continue
                        best = 0.0
                        for dg in self._doc_tri[d]:
                            if dg and abs(len(dg) - len(grams)) <= 3:
                                best = max(best, len(grams & dg)
                                           / len(grams | dg))
                        if best >= 0.45:
                            scores[d] += 0.5 * best * self._idf(
                                max(1, len(cand)))
        ranked = [(d, round(sc, 4)) for d, sc in scores.most_common()
                  if sc >= min_score]
        return ranked[:k]

    def stats(self) -> dict:
        return {"docs": len(self.docs), "exact_terms": len(self._exact),
                "stems": len(self._stem), "concepts_used": len(self._concept),
                "trigrams": len(self._tri),
                "lexicon_variants": len(_LEXICON),
                "lexicon_concepts": len(_CONCEPTS)}

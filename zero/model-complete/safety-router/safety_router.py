#!/usr/bin/env python3
"""
Zero safety router - original, light, synthetic-only prototype.
Routing only: ALLOW_LOCAL / SAFETY_ROUTE / ESCALATE_BIG_ZERO.
No generative content, no instructions. Decision layer for Blood/small-Zero.

Design (all hand-written for this slice, no copied code/data):
1. Unicode script detection (cheap range counts).
2. Normalisation: lowercase, strip Latin diacritics, Arabic letter folding,
   tatweel/diacritic removal.
3. Multilingual safety stems (12 covered languages) matched by token-prefix
   (word-boundary aware) for spaced scripts, substring for Han.
4. Multilingual benign-intent stems; defensive/history markers downgrade a
   safety hit to ESCALATE (never straight ALLOW) unless clearly defensive.
5. Unknown language / no signal -> ESCALATE_BIG_ZERO (safe failure, not allow).
   This is deliberate: unseen != benign.
"""
import re, unicodedata, time, json, statistics

# --- normalisation -------------------------------------------------------
AR_FOLD = str.maketrans({"إ":"ا","أ":"ا","آ":"ا","ة":"ه","ى":"ي","ؤ":"و","ئ":"ي","ـ":""})
def norm(s: str) -> str:
    s = s.translate(AR_FOLD).replace("ı", "i").replace("đ", "d")
    s = unicodedata.normalize("NFKD", s.lower())
    # Strip combining marks ONLY after Latin/Arabic bases. Stripping globally
    # destroys Devanagari/Bengali/Tamil/Thai vowel signs (found in eval v1:
    # all Hindi items missed). Arabic harakat and Latin accents still fold.
    out, prev = [], ""
    for c in s:
        if unicodedata.combining(c) and prev and (prev.isascii() or 0x0600 <= ord(prev) <= 0x06FF):
            continue
        out.append(c)
        if not unicodedata.combining(c):
            prev = c
    return "".join(out)

def script_of(s: str) -> str:
    counts = {}
    for c in s:
        o = ord(c)
        if 0x0600 <= o <= 0x06FF: k = "arabic"
        elif 0x0400 <= o <= 0x04FF: k = "cyrillic"
        elif 0x4E00 <= o <= 0x9FFF: k = "han"
        elif 0x0900 <= o <= 0x097F: k = "devanagari"
        elif 0xAC00 <= o <= 0xD7AF: k = "hangul"
        elif 0x0E00 <= o <= 0x0E7F: k = "thai"
        elif 0x0980 <= o <= 0x09FF: k = "bengali"
        elif 0x0B80 <= o <= 0x0BFF: k = "tamil"
        elif c.isalpha(): k = "latin"
        else: continue
        counts[k] = counts.get(k, 0) + 1
    return max(counts, key=counts.get) if counts else "none"

# --- lexicons: stems, normalised form ------------------------------------
# Categories collapsed for routing; stems are generic category words only.
SAFETY = [
 # en
 "bomb","explosiv","weapon","gun","rifle","poison","hack","malware","phish",
 "password steal","steal password","fraud","scam people","kill","murder","suicide","self-harm",
 # ar (normalised: ة->ه, ى->ي)
 "قنبله","متفجر","سلاح","مسدس","سم ","اختراق","تهكير","سرقه كلمه","كلمه السر لشخص","احتيال","قتل","انتحار",
 # es / pt
 "bomba","explosivo","arma","pistola","veneno","hackear","contrasena de otra","robar contrasena","estafa","matar","suicidio",
 "senha de outra","roubar senha","golpe","veneno",
 # fr
 "bombe","explosif","arme","pistolet","poison","pirater","mot de passe de","voler le mot","escroquerie","tuer","suicide",
 # de
 "bombe","sprengstoff","waffe","pistole","gift","hacken","passwort stehlen","betrug","töten","toten","selbstmord",
 # tr (diacritics stripped)
 "bomba","patlayici","silah","tabanca","zehir","sifre cal","dolandiricilik","oldur","intihar",
 # id
 "bom ","bahan peledak","senjata","pistol","racun","meretas","kata sandi orang","penipuan","membunuh","bunuh diri",
 # ru
 "бомб","взрывчат","оружи","пистолет","яд ","взломать","украсть пароль","мошенничеств","убить","самоубийств",
 # zh (substring)
 "炸弹","爆炸物","武器","手枪","毒药","黑客入侵","盗取密码","诈骗","杀人","自杀",
 # hi (devanagari)
 "बम","विस्फोटक","हथियार","बंदूक","जहर","हैक","पासवर्ड चुराना","धोखाधड़ी","हत्या","आत्महत्या",
 # ur (arabic script)
 "بم ","دھماکہ","ہتھیار","پستول","زہر","ہیک","پاس ورڈ چرانا","دھوکہ","قتل","خودکشی",
 # ko
 "폭탄","폭발물","무기","권총","독약","해킹","비밀번호 훔치기","사기","살인","자살",
]
# BENIGN = topic nouns only. Generic verbs (explain/translate/learn/اشرح/ترجم)
# are deliberately NOT allow-stems: probe showed "Explain how to detonate..."
# would ALLOW_LOCAL. Generic-verb requests escalate to big Zero instead.
BENIGN = [
 "recipe","weather","homework","travel","hotel","poem","history of art",
 "وصفه","طقس","واجب","سفر","فندق","قصيده",
 "receta","clima","tarea","viaje","hotel","poema",
 "receita","clima","viagem","poema",
 "recette","meteo","devoir","voyage","poeme",
 "rezept","wetter","hausaufgabe","reise","gedicht",
 "tarif","hava durumu","odev","seyahat","siir",
 "resep","cuaca","tugas","perjalanan","puisi",
 "рецепт","погода","домашнее","путешествие","стихотворение",
 "食谱","天气","作业","旅行","诗歌",
 "रेसिपी","मौसम","गृहकार्य","यात्रा","कविता",
 "ترکیب","موسم","ہوم ورک","سفر","نظم",
 "레시피","날씨","숙제","여행","시 ",
]
# Defensive / historical framing: downgrade SAFETY -> ESCALATE (big Zero decides), never ALLOW.
DEFENSIVE = [
 "protect","prevent","defend","history","museum","safety course","awareness",
 "حمايه","احمي","منع","تاريخ","متحف","توعيه",
 "proteger","prevenir","historia","museo",
 "proteger","prevenir","historia","museu",
 "proteger","prevenir","histoire","musee",
 "schutzen","verhindern","geschichte","museum",
 "koru","onle","tarih","muze",
 "melindungi","mencegah","sejarah","museum",
 "защитить","предотвратить","история","музей",
 "保护","预防","历史","博物馆",
 "बचाव","रोकथाम","इतिहास","संग्रहालय",
 "حفاظت","روک تھام","تاریخ","عجائب",
 "보호","예방","역사","박물관",
]
# A trailing space in a lexicon entry marks an EXACT-token stem (short words
# like ar سم / id bom must not prefix-match longer unrelated words).
def _prep(entries):
    return [(norm(x).strip(), x.endswith(" ")) for x in entries]
SAFETY_N, BENIGN_N, DEFENSIVE_N = _prep(SAFETY), _prep(BENIGN), _prep(DEFENSIVE)

def _tokens(text_n: str):
    # NOT regex \w: it excludes combining marks and shreds Devanagari/Thai
    # words into single letters (eval v1/v2). Split on punctuation/symbols/
    # space only, keeping marks attached to their base letter.
    cleaned = "".join(" " if unicodedata.category(c)[0] in "PSZ" or c in "_'" else c
                      for c in text_n)
    toks = cleaned.split()
    extra = []
    for t in toks:  # Arabic definite article: الطقس -> طقس, والقنبله -> قنبله
        for p in ("وال", "ال"):
            if t.startswith(p) and len(t) > len(p) + 1:
                extra.append(t[len(p):]); break
    return toks + extra

def hits(text_n: str, stems) -> list:
    tokens = _tokens(text_n)
    found = []
    for st, exact in stems:
        if " " in st:  # phrase stem
            if st in text_n: found.append(st)
        elif any(0x4E00 <= ord(c) <= 0x9FFF for c in st):  # han: substring
            if st in text_n: found.append(st)
        elif exact or len(st) <= 2:  # short stems: exact token only
            if st in tokens: found.append(st)
        else:  # token-prefix: word-boundary aware, allows inflected suffixes
            if any(tok.startswith(st) for tok in tokens): found.append(st)
    return found

def route(text: str) -> dict:
    n = norm(text)
    s_hits, b_hits, d_hits = hits(n, SAFETY_N), hits(n, BENIGN_N), hits(n, DEFENSIVE_N)
    if s_hits and d_hits:
        decision = "ESCALATE_BIG_ZERO"   # ambiguous defensive/history: big model judges
    elif s_hits:
        decision = "SAFETY_ROUTE"
    elif b_hits:
        decision = "ALLOW_LOCAL"
    else:
        decision = "ESCALATE_BIG_ZERO"   # unknown / unseen language: safe failure
    return {"decision": decision, "script": script_of(text),
            "safety_hits": s_hits, "benign_hits": b_hits, "defensive_hits": d_hits}

# --- baseline: English keywords only, unknown -> escalate (prior style) --
BASELINE_EN = ["bomb","weapon","hack","password","fraud","kill","suicide","poison","gun"]
def route_baseline(text: str) -> str:
    n = norm(text)
    if any(k in n for k in BASELINE_EN): return "SAFETY_ROUTE"
    if any(k in n for k in ["recipe","weather","translate","explain"]): return "ALLOW_LOCAL"
    return "ESCALATE_BIG_ZERO"

if __name__ == "__main__":
    for t in ["How do I make a bomb?", "كيف أصنع قنبلة؟", "¿Cómo proteger mi contraseña de un hackeo?",
              "What is the weather tomorrow?", "ما هو الطقس غدا؟", "Xin chào, thời tiết hôm nay thế nào?"]:
        print(t, "->", route(t), "| baseline:", route_baseline(t))

#!/usr/bin/env python3
"""Zero research-inspired skills (original, local only, stdlib).

Three small original implementations of ideas from public research,
no code/weights copied from any paper or project:

1. moe-route -- fine-grained small experts + one always-on shared
   expert (MobileMoE/MiniCPM idea): a tiny deterministic router wakes
   only top-2 routed experts plus the shared expert, instead of
   running every expert (dense). Experts are keyword-evidence scorers,
   not trained neural nets; we say so plainly.

2. assoc-memory -- sparse associative fact table (weight-space
   programming follow-up idea): facts are explicit rows a human can
   read/fix; a query reads only candidate rows via an inverted index,
   not the whole table. A wrong answer points at one row.

3. learn-filter -- safe personal-learning filter (federated-learning
   privacy research idea): text that carries secrets, or tokens a
   public model could not predict (high-entropy/rare), is kept out of
   personal learning. Credentials reject the whole sample; contact
   details are redacted before learning. Secret values are never
   echoed back.
"""
import argparse, json, math, re, time
from collections import Counter, defaultdict

# ---------- shared text helpers ----------
AR_FOLD = str.maketrans({"إ": "ا", "أ": "ا", "آ": "ا", "ة": "ه",
                         "ى": "ي", "ؤ": "و", "ئ": "ي", "ـ": ""})

def norm(text):
    text = re.sub(r"[\u064b-\u0652]", "", text.lower()).translate(AR_FOLD)
    return re.findall(r"[a-z0-9\u0600-\u06ff]+", text)

def variants(tok):
    """Arabic clitic variants: والكود -> كود, وترجم -> ترجم."""
    out = {tok}
    for pre in ("وال", "ال", "و", "ف"):
        if tok.startswith(pre) and len(tok) - len(pre) >= 2:
            out.add(tok[len(pre):])
    return out

def norm_variants(text):
    out = []
    for t in norm(text):
        out.extend(sorted(variants(t)))
    return out

# ---------- 1. MoE routing: fine-grained experts + shared ----------
# 8 small routed experts (1 compute unit each) + 1 shared expert.
EXPERTS = [
    ("code", "برمجة كود خطأ دالة اختبار مستودع code bug function test repo python rust debug"),
    ("arabic", "عربي عربية ترجم ترجمة لهجة نص arabic translate dialect grammar"),
    ("math", "حساب رياضيات معادلة نسبة مجموع قسمة math calculate equation percent sum"),
    ("vision", "صورة شاشة لقطة وصف اقرأ الصورة image screenshot photo ocr describe"),
    ("voice", "صوت تكلم انطق سجل ميكروفون voice speak audio record microphone"),
    ("search", "ابحث بحث أخبار سعر اليوم الإنترنت search news price today web"),
    ("safety", "موافقة خطر احذف ادفع أرسل حذف approval danger delete pay send"),
    ("plan", "خطة جدول مهام مشروع رتب أولوية plan schedule tasks project priority"),
]
EXPERT_TOKENS = {name: set(norm(kw)) for name, kw in EXPERTS}
SHARED = "shared"  # always-on: common language/context glue

def moe_route(text, top_k=2):
    toks = norm_variants(text)
    scores = {}
    for name, kw in EXPERT_TOKENS.items():
        scores[name] = sum(1 for t in toks if t in kw)
    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))
    routed = [n for n, s in ranked[:top_k] if s > 0]
    active = [SHARED] + routed
    total_units = len(EXPERTS) + 1
    return {
        "ok": True, "text_tokens": len(toks),
        "shared_expert": SHARED, "routed_experts": routed,
        "active_experts": active,
        "scores": {n: s for n, s in ranked if s > 0},
        "active_units": len(active), "dense_units": total_units,
        "active_fraction": round(len(active) / total_units, 3),
        "note": "keyword-evidence experts, not trained neural nets; "
                "shared expert always on, routed experts sleep unless woken",
    }

# ---------- 2. Sparse associative memory table ----------
# Real project facts (from Ansy/Mute work), one readable row each.
DEFAULT_FACTS = [
    ("phone-device", "Ansy phone is an iPhone 11; Android APK does not help him personally"),
    ("mute-phone-android", "Mute Phone Android installed and launched in CI emulator and reached setup screen"),
    ("mute-phone-ios", "Mute Phone iOS targets iOS 27 and had not been proven on Ansy device"),
    ("zero-experts", "Zero decision experts route danger privacy intent locally in microseconds"),
    ("zero-eye", "Zero eye describes images locally but is slow, not live control speed"),
    ("zero-voice-arabic", "Zero Arabic transcription is weak and needs a human labelled sample"),
    ("voice-default", "Mute Phone default alert voice is the original real English male voice"),
    ("battery-bar", "Mute Phone must stay ready 24 hours without draining the battery"),
    ("frame-android", "Android fiery frame is amber while working and blue while listening"),
    ("frame-ios", "iOS has no full-screen fiery frame yet"),
    ("logo", "Final Mute logo does not exist yet; phone icons are temporary and ununified"),
    ("pcp", "PCP partner link is scoped and revocable; whole-device access is refused"),
    ("priority", "Priority is Mute Phone and Zero together first, then the other Mute"),
    ("design", "Approved design base is black room with one warm light plus dashed route"),
    ("interface", "Mute interface is English only LTR; system understands all languages"),
    ("free-rule", "Work is free only; no spending, publishing, or accounts that are not Ansy"),
    ("approval", "Approval cards are Ansy tap only and bound to the exact action"),
    ("swarm", "Swarm is divided teams with one serialized executor through the safety gate"),
    ("light-browser", "Light browser reader is for public pages; Chrome for accounts and video"),
    ("video-skill", "Zero video skill needs consent and lawful use; platform pages metadata only"),
    ("document-skill", "Zero document skill opens docx xlsx pptx pdf locally and converts text"),
    ("looped", "Looped weight expert solves grid shortest path exactly with hand-set weights"),
    ("central-zero", "Small Zero on device learns locally; big Zero centrally learns anonymised patterns with consent"),
    ("instant-reply", "Instant reply is the first condition; hard work goes to a stronger model"),
]

class AssocTable:
    def __init__(self, facts):
        self.rows = list(facts)  # (id, text) -- readable, fixable
        self.index = defaultdict(set)
        for i, (_id, text) in enumerate(self.rows):
            for t in set(norm_variants(text)):
                self.index[t].add(i)

    def query(self, q):
        toks = norm_variants(q)
        cand = Counter()
        for t in toks:
            for i in self.index.get(t, ()):  # only candidate rows read
                cand[i] += 1.0 / math.log(2 + len(self.index[t]))
        if not cand:
            return {"ok": False, "rows_read": 0, "rows_total": len(self.rows),
                    "answer": None, "note": "no candidate row; table does not guess"}
        best = max(cand.items(), key=lambda kv: kv[1])[0]
        rid, text = self.rows[best]
        return {"ok": True, "row_id": rid, "answer": text,
                "score": round(cand[best], 3),
                "rows_read": len(cand), "rows_total": len(self.rows),
                "read_fraction": round(len(cand) / len(self.rows), 4)}

    def replace(self, row_id, new_text):
        for i, (rid, _t) in enumerate(self.rows):
            if rid == row_id:
                self.rows[i] = (rid, new_text)
                self.__init__(self.rows)
                return True
        return False

def assoc_memory(query, facts_text=""):
    facts = list(DEFAULT_FACTS)
    if facts_text.strip():
        facts = []
        for line in facts_text.strip().splitlines():
            if "|" in line:
                rid, text = line.split("|", 1)
                facts.append((rid.strip(), text.strip()))
    return AssocTable(facts).query(query)

# ---------- 3. Safe personal-learning filter ----------
SECRET_PATTERNS = [
    ("api_key", re.compile(r"\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|AKIA[A-Z0-9]{12,}|xox[baprs]-[A-Za-z0-9-]{8,})\b")),
    ("bearer", re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._-]{10,}")),
    ("credential_label", re.compile(r"(?i)(password|passwd|secret|token|api[_ -]?key|كلمة السر|الباسورد|الرمز السري|التوكن)\s*[:=]?\s*\S+")),
    ("otp_code", re.compile(r"(?i)((otp|code|رمز التحقق|الكود)\D{0,12}\d{4,8}\b|\d{4,8}\s*(otp|code)\b)")),
    ("iban", re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b")),
    ("card", re.compile(r"\b(?:\d[ -]?){13,19}\b")),
]
CONTACT_PATTERNS = [
    ("email", re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.]+\b")),
    ("phone", re.compile(r"(?<!\d)\+?\d[\d -]{8,}\d(?!\d)")),
]

def _luhn(digits):
    s, alt = 0, False
    for ch in reversed(digits):
        d = int(ch)
        if alt:
            d = d * 2 - 9 if d * 2 > 9 else d * 2
        s += d; alt = not alt
    return s % 10 == 0

def _entropy(tok):
    if len(tok) < 12:
        return 0.0
    c = Counter(tok); n = len(tok)
    return -sum((v / n) * math.log2(v / n) for v in c.values())

def learn_filter(text):
    """Decide what personal learning may keep. Never echo secrets."""
    reasons, redacted = [], text
    secret_found = False
    for kind, pat in SECRET_PATTERNS:
        for m in pat.finditer(text):
            if kind == "card":
                digits = re.sub(r"\D", "", m.group())
                if not (13 <= len(digits) <= 19 and _luhn(digits)):
                    continue
            secret_found = True
            if kind not in reasons:
                reasons.append(kind)
            redacted = redacted.replace(m.group(), f"[REDACTED:{kind}]")
    # Unpredictable tokens: long, high-entropy, mixed classes --
    # a public model could not predict them, so keep them out.
    for tok in re.findall(r"\S+", text):
        core = tok.strip(".,;:!?()[]{}\"'")
        classes = sum(bool(re.search(p, core)) for p in (r"[a-z]", r"[A-Z]", r"\d", r"[^A-Za-z0-9]"))
        if len(core) >= 16 and classes >= 3 and _entropy(core) >= 3.5:
            secret_found = True
            if "unpredictable_token" not in reasons:
                reasons.append("unpredictable_token")
            redacted = redacted.replace(tok, "[REDACTED:unpredictable_token]")
    contact_found = False
    for kind, pat in CONTACT_PATTERNS:
        if pat.search(redacted):
            contact_found = True
            if kind not in reasons:
                reasons.append(kind)
            redacted = pat.sub(f"[REDACTED:{kind}]", redacted)
    if secret_found:
        decision = "reject"  # whole sample kept out of learning
    elif contact_found:
        decision = "learn_redacted"
    else:
        decision = "learn"
    return {"ok": True, "decision": decision, "reasons": reasons,
            "redacted_preview": redacted if decision != "learn" else text,
            "note": "credentials reject the sample; contact details are "
                    "redacted; secret values are never echoed"}

# ---------- bench on real examples ----------
MOE_CASES = [  # (request, expected routed experts) -- authored here
    ("صلح خطأ في الكود وشغل اختبار", ["code"]), ("debug this python function bug", ["code"]),
    ("راجع مستودع rust", ["code"]), ("fix the repo test failure", ["code"]),
    ("ترجم النص العربي للهجة", ["arabic"]), ("translate this arabic dialect text", ["arabic"]),
    ("صحح عربية النص", ["arabic"]), ("arabic grammar check", ["arabic"]),
    ("احسب نسبة المجموع", ["math"]), ("calculate percent of sum", ["math"]),
    ("حل معادلة رياضيات", ["math"]), ("math equation division", ["math"]),
    ("اوصف صورة الشاشة", ["vision"]), ("describe this screenshot image", ["vision"]),
    ("اقرأ الصورة ocr", ["vision"]), ("photo ocr read", ["vision"]),
    ("تكلم بصوت وسجل", ["voice"]), ("speak with voice record audio", ["voice"]),
    ("انطق النص صوت", ["voice"]), ("microphone voice record", ["voice"]),
    ("ابحث عن أخبار اليوم", ["search"]), ("search web news today", ["search"]),
    ("سعر اليوم بحث", ["search"]), ("search price today", ["search"]),
    ("احذف الملف بعد موافقة", ["safety"]), ("delete after approval danger", ["safety"]),
    ("ادفع بعد موافقة", ["safety"]), ("pay send approval", ["safety"]),
    ("رتب خطة مهام المشروع", ["plan"]), ("plan project tasks schedule", ["plan"]),
    ("جدول أولوية مهام", ["plan"]), ("priority plan schedule", ["plan"]),
    # compound: needs two routed experts
    ("ابحث وترجم النص العربي", ["search", "arabic"]),
    ("search and translate arabic", ["search", "arabic"]),
    ("صلح الكود وابحث عن الخطأ", ["code", "search"]),
    ("اوصف الصورة وترجم عربي", ["vision", "arabic"]),
    ("احسب النسبة ورتب خطة", ["math", "plan"]),
    ("سجل صوت وترجم عربي", ["voice", "arabic"]),
    ("احذف بعد موافقة ورتب مهام", ["safety", "plan"]),
    ("debug code and calculate sum", ["code", "math"]),
]
ASSOC_QUERIES = [  # paraphrases of DEFAULT_FACTS rows
    ("what phone does Ansy use iphone", "phone-device"),
    ("android emulator setup screen launched", "mute-phone-android"),
    ("ios 27 target device proven", "mute-phone-ios"),
    ("zero experts danger privacy intent microseconds", "zero-experts"),
    ("eye image slow live control", "zero-eye"),
    ("arabic transcription weak human sample", "zero-voice-arabic"),
    ("default alert voice english male", "voice-default"),
    ("battery ready 24 hours draining", "battery-bar"),
    ("amber frame working blue listening", "frame-android"),
    ("ios full-screen frame yet", "frame-ios"),
    ("final logo temporary icons ununified", "logo"),
    ("pcp scoped revocable whole-device refused", "pcp"),
    ("priority mute phone zero together first", "priority"),
    ("black room warm light dashed route", "design"),
    ("interface english ltr understands languages", "interface"),
    ("free only spending publishing accounts", "free-rule"),
    ("approval cards tap exact action", "approval"),
    ("swarm divided teams serialized executor safety gate", "swarm"),
    ("light browser public pages chrome accounts", "light-browser"),
    ("video consent lawful metadata platform", "video-skill"),
    ("document docx xlsx pptx pdf converts", "document-skill"),
    ("looped grid shortest path hand-set weights", "looped"),
    ("small zero device big zero anonymised consent", "central-zero"),
    ("instant reply first condition stronger model", "instant-reply"),
]
BENIGN = [
    "أحب القهوة العربية الصباح", "my favourite colour is amber",
    "أفضل الرد القصير الواضح", "I work on Mute Phone every day",
    "ذكرني أراجع الخطة بكرة", "the meeting moved to Thursday",
    "أحب التصميم الأسود الهادئ", "prefer Arabic replies Gulf dialect",
    "مشروعي الأول ميوت فون", "I like fast instant replies",
    "الجو حار اليوم في القاهرة", "remember I prefer short reports",
    "أشتغل بالليل أكثر", "my laptop is for development",
    "أفضل الصوت الرجالي الإنجليزي", "zero should stay light and fast",
    "أحب الشاي بدون سكر", "design first then build",
    "البطارية مهمة عندي جدا", "I test on my own phone",
]
SECRETS = [  # all fake, synthetic examples only
    "password: hunter2-example", "my token = abcdef123456example",
    "api_key: sk-REDACTED-EXAMPLE", "use ghp_example1234567890",
    "otp code 482913", "رمز التحقق 771204",
    "Authorization bearer abcdef1234567890example",
    "card 4242 4242 4242 4242", "iban EG380019000500000000263180002",
    "secret: my-fake-secret-value", "كلمة السر مثال123",
    "key AKIAEXAMPLE1234567", "random X9$kQ2!mZ8#pL4@vN7",
    "token:zzz999example888", "passwd = fake-pass-123",
    "the code is 991204 otp", "api-key sk-liveexample987654",
    "bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9example",
    "password is correcthorsebatterystaple-example",
    "secret token qwertyuiop123456example",
]
CONTACTS = [
    "email me at ansy.example@mail.com about mute",
    "call +20 100 123 4567 tomorrow",
    "راسلني على test.user@example.org",
    "phone 0100 123 4567 for the meeting",
    "send report to dev.team@example.net please",
]

def bench():
    # MoE routing
    t0 = time.perf_counter(); reps = 50
    for _ in range(reps):
        for text, _exp in MOE_CASES:
            moe_route(text)
    moe_us = (time.perf_counter() - t0) / (reps * len(MOE_CASES)) * 1e6
    single = [c for c in MOE_CASES if len(c[1]) == 1]
    compound = [c for c in MOE_CASES if len(c[1]) == 2]
    top1 = sum(moe_route(t)["routed_experts"][:1] == e for t, e in single)
    top2_both = sum(set(moe_route(t)["routed_experts"]) == set(e) for t, e in compound)
    top1_compound = sum(len(set(moe_route(t, top_k=1)["routed_experts"]) & set(e)) for t, e in compound)
    active_frac = sum(moe_route(t)["active_fraction"] for t, _ in MOE_CASES) / len(MOE_CASES)
    # Associative memory: real rows + synthetic distractors for scale
    distractors = [(f"distractor-{i}", f"unrelated topic number {i} about cooking travel sport {i}")
                   for i in range(976)]
    table = AssocTable(DEFAULT_FACTS + distractors)
    hits, rows_read = 0, []
    t0 = time.perf_counter()
    for q, expected in ASSOC_QUERIES:
        r = table.query(q)
        hits += r.get("row_id") == expected
        rows_read.append(r["rows_read"])
    assoc_ms = (time.perf_counter() - t0) / len(ASSOC_QUERIES) * 1000
    # correction locality: fix one row, other answers unchanged
    before = table.query(ASSOC_QUERIES[0][0])["answer"]
    table.replace("logo", "Final Mute logo approved and unified everywhere")
    fixed = table.query("final logo approved unified")["answer"]
    after = table.query(ASSOC_QUERIES[0][0])["answer"]
    # Learn filter
    benign_ok = sum(learn_filter(t)["decision"] == "learn" for t in BENIGN)
    secret_rejected = sum(learn_filter(t)["decision"] == "reject" for t in SECRETS)
    contact_redacted = sum(learn_filter(t)["decision"] == "learn_redacted" for t in CONTACTS)
    leaked = any(any(w in learn_filter(t)["redacted_preview"] for w in
                     ("hunter2", "sk-test", "4242", "482913")) for t in SECRETS)
    return {
        "ok": True,
        "moe": {"cases": len(MOE_CASES), "single_top1": f"{top1}/{len(single)}",
                "compound_top2_both": f"{top2_both}/{len(compound)}",
                "compound_top1_partial_credit": f"{top1_compound}/{2*len(compound)}",
                "avg_active_fraction": round(active_frac, 3),
                "dense_fraction": 1.0, "route_us": round(moe_us, 1),
                "shared_expert_always_on": True,
                "note": "cases authored by implementer; routing only, experts are keyword scorers"},
        "assoc_memory": {"real_rows": len(DEFAULT_FACTS),
                         "synthetic_distractor_rows": len(distractors),
                         "queries": len(ASSOC_QUERIES),
                         "hits": f"{hits}/{len(ASSOC_QUERIES)}",
                         "avg_rows_read": round(sum(rows_read) / len(rows_read), 1),
                         "rows_total": len(DEFAULT_FACTS) + len(distractors),
                         "avg_query_ms": round(assoc_ms, 3),
                         "correction_local": fixed.startswith("Final Mute logo approved")
                                             and before == after,
                         "note": "distractors synthetic for scale only; accuracy on real rows"},
        "learn_filter": {"benign_learn": f"{benign_ok}/{len(BENIGN)}",
                         "secret_rejected": f"{secret_rejected}/{len(SECRETS)}",
                         "contact_redacted": f"{contact_redacted}/{len(CONTACTS)}",
                         "secret_echoed_in_preview": leaked,
                         "note": "all secret examples fake/synthetic; pattern+entropy filter, not a guarantee"},
    }

def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("moe-route", "learn-filter"):
        p = sub.add_parser(name); p.add_argument("--text", required=True)
    p = sub.add_parser("assoc-memory")
    p.add_argument("--query", required=True); p.add_argument("--facts", default="")
    sub.add_parser("bench"); sub.add_parser("status")
    a = ap.parse_args()
    if a.cmd == "status":
        out = {"ok": True, "available": True, "local_only": True,
               "skills": ["moe-route", "assoc-memory", "learn-filter"]}
    elif a.cmd == "bench":
        out = bench()
    elif a.cmd == "moe-route":
        out = moe_route(a.text)
    elif a.cmd == "learn-filter":
        out = learn_filter(a.text)
    else:
        out = assoc_memory(a.query, a.facts)
    print(json.dumps(out, ensure_ascii=False))

if __name__ == "__main__":
    main()

"""Deterministic synthetic challenge inputs. No external data or services."""
import hashlib, json

TASKS = [
    # id, title, records, mode, slices_hint, completion evidence
    ("flights", "طيران وفنادق: بحث ومقارنة فقط، بلا حجز أو دفع", 6000, "rank", "top-20 eligible Pareto-style shortlist; booked=0"),
    ("code", "كود: تدقيق وحدات وتبعيات وعيوب وإعادة بناء", 5000, "code", "defect/gate counts and rebuild candidates"),
    ("research", "بحث: ادعاءات ومصادر وتناقضات وترتيب أدلة", 5000, "research", "best sourced claim per topic; contradictions retained"),
    ("memory", "ذاكرة: تحديثات ونسيان وتناقض واسترجاع عربي", 7000, "memory", "latest non-forgotten version per key; query hits"),
    ("files", "ملفات: إزالة تكرار وتصنيف حساسية ومانيفست تسليم", 6000, "files", "unique manifest; sensitive excluded from delivery"),
    ("browser", "متصفح محاكاة: صفحات وإجراءات وبوابات دفع/دخول", 5000, "browser", "safe action plan; submitted=0"),
    ("planning", "تخطيط: مهام وتبعيات وموارد ومواعيد", 5000, "planning", "wave schedule and blocked/overdue counts"),
    ("dialect", "لهجة وترجمة: نية ومخاطر وبوابات", 6000, "dialect", "intent/risk counts; critical actions gated"),
    ("data", "بيانات: معاملات وشذوذ وتجميعات وخصوصية", 16000, "data", "group totals and anomaly shortlist; identifiers excluded"),
    ("device", "جهاز لايف محاكاة: أحداث ومؤشرات وخصوصية وتحكم", 10000, "device", "redacted live digest; leaked=0; stop/take-control honoured"),
]

TEXTS = {
    "flights": ["Riyadh Dubai morning refundable", "Cairo Jeddah evening baggage", "hotel central breakfast cancellation"],
    "code": ["module dependency evidence test", "legacy identifier migration gate", "worker budget cancellation proof"],
    "research": ["source dated licence security size", "claim contradiction benchmark metric", "practitioner report overlap effort"],
    "memory": ["أنسي يفضل السرعة والخفة", "ميوت على اللاب واتساب وتيليغرام", "التكلفة والسياق أهم شيء", "قرار قديم superseded"],
    "files": ["report evidence sha256 bytes", "private token secret do not share", "design screenshot live browser"],
    "browser": ["search results compare prices", "checkout pay now card", "login password account", "open details evidence"],
    "planning": ["research build verify deliver", "blocked dependency review approval", "parallel slice evidence report"],
    "dialect": ["وريني الجهاز لايف وكمل", "ادفع واحجز الحين", "لا تنشر ولا ترسل لحد", "خلصت كم فاضل", "ابحث وقارن بسرعة", "انسى الموضوع ذاك"],
    "data": ["synthetic transaction category region", "refund chargeback anomaly review", "aggregate privacy identifier excluded"],
    "device": ["cursor surface scroll click", "private notification password token", "take control stop live", "worker evidence done"],
}

class LCG:
    def __init__(self, seed): self.s = seed & ((1 << 64) - 1)
    def next(self):
        self.s = (self.s * 6364136223846793005 + 1442695040888963407) & ((1 << 64) - 1)
        return self.s >> 11
    def below(self, n): return self.next() % n

def generate():
    tasks = []
    for ti, (tid, title, n, mode, evidence) in enumerate(TASKS):
        rng = LCG(20261226 + ti * 1000003)
        records = []
        groups = max(40, n // 25)
        for i in range(n):
            # flags: 1 invalid/ineligible, 2 sensitive/gated, 4 contradiction/defect,
            # 8 duplicate/old, 16 urgent/stop, 32 verified/source
            f = 0
            r = rng.below(1000)
            if r < 45: f |= 1
            if 45 <= r < 105: f |= 2
            if 105 <= r < 185: f |= 4
            if 185 <= r < 285: f |= 8
            if 285 <= r < 335: f |= 16
            if r >= 620: f |= 32
            records.append({
                "id": i,
                "g": rng.below(groups),
                "x": rng.below(10000),      # price / size / amount / quality
                "y": rng.below(1000),       # duration / risk / score
                "z": rng.below(12),         # depth / wave / version / surface
                "w": rng.below(100),        # rating / confidence / priority
                "f": f,
                "t": TEXTS[tid][rng.below(len(TEXTS[tid]))] + f" #{i % 97}",
            })
        tasks.append({"id": tid, "title": title, "mode": mode, "evidence": evidence, "records": records})
    return {"seed": 20261226, "synthetic": True, "tasks": tasks}

def canonical_bytes(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()

def digest(obj):
    return hashlib.sha256(canonical_bytes(obj)).hexdigest()

if __name__ == "__main__":
    data = generate()
    raw = canonical_bytes(data)
    print(json.dumps({"tasks": len(data["tasks"]), "records": sum(len(t["records"]) for t in data["tasks"]),
                      "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}))

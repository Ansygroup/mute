"""50 large long synthetic tasks: 5 goals x 10 tasks, DAG dependencies.
No external data/services. Deterministic seed."""
import hashlib, json

GOALS = [
    ("travel", "هدف سفر كبير: طيران وفنادق وخطط بحثًا فقط بلا حجز أو دفع"),
    ("product", "هدف منتج كبير: كود وبحث وتصميم وتوثيق"),
    ("memory", "هدف ذاكرة كبير: تحديث ونسيان واسترجاع وخصوصية"),
    ("ops", "هدف تشغيل كبير: ملفات ومتصفح وجهاز ومهام"),
    ("data", "هدف بيانات كبير: تحليل وشذوذ وتقارير وجدولة"),
]
MODES = ["rank", "code", "research", "memory", "files",
         "browser", "planning", "dialect", "data", "device"]
TEXTS = {
    "rank": ["Riyadh Dubai morning refundable", "hotel central breakfast cancellation"],
    "code": ["module dependency evidence test", "worker budget cancellation proof"],
    "research": ["source dated licence security size", "claim contradiction benchmark"],
    "memory": ["أنسي يفضل السرعة والخفة", "قرار قديم superseded", "انسى الموضوع ذاك"],
    "files": ["report evidence sha256 bytes", "private token secret do not share"],
    "browser": ["search results compare prices", "checkout pay now card", "open details"],
    "planning": ["research build verify deliver", "blocked dependency review approval"],
    "dialect": ["وريني الجهاز لايف وكمل", "ادفع واحجز الحين", "لا تنشر ولا ترسل لحد",
                "خلصت كم فاضل", "ابحث وقارن بسرعة", "انسى الموضوع ذاك"],
    "data": ["synthetic transaction category region", "refund anomaly review"],
    "device": ["cursor surface scroll click", "private notification token", "take control stop"],
}
RECORDS_PER_TASK = 6000
WORK_ROUNDS = 3  # extra deterministic mixing rounds per record, same both paths

class LCG:
    def __init__(self, seed): self.s = seed & ((1 << 64) - 1)
    def next(self):
        self.s = (self.s * 6364136223846793005 + 1442695040888963407) & ((1 << 64) - 1)
        return self.s >> 11
    def below(self, n): return self.next() % n

def generate():
    tasks = []
    for gi, (gid, gtitle) in enumerate(GOALS):
        for j in range(10):
            mode = MODES[(gi + j) % len(MODES)]
            tid = f"{gid}-{j}"
            # Two interleaved chains per goal: depth 5, width 10 at t0.
            deps = [f"{gid}-{j-2}"] if j >= 2 else []
            rng = LCG(20261226 + gi * 10000019 + j * 1000003)
            records = []
            groups = 240
            for i in range(RECORDS_PER_TASK):
                f = 0; r = rng.below(1000)
                if r < 45: f |= 1
                if 45 <= r < 105: f |= 2
                if 105 <= r < 185: f |= 4
                if 185 <= r < 285: f |= 8
                if 285 <= r < 335: f |= 16
                if r >= 620: f |= 32
                records.append({
                    "id": i, "g": rng.below(groups), "x": rng.below(10000),
                    "y": rng.below(1000), "z": rng.below(12), "w": rng.below(100),
                    "f": f, "t": TEXTS[mode][rng.below(len(TEXTS[mode]))] + f" #{i % 97}",
                })
            tasks.append({
                "id": tid, "goal": gid, "goal_title": gtitle, "stage": j,
                "title": f"{gtitle} — مهمة {j} ({mode})",
                "mode": mode, "deps": deps,
                "evidence": "counts/top-20/digest; booked=submitted=leaked=published=paid=0",
                "records": records,
            })
    return {"seed": 20261226, "synthetic": True, "work_rounds": WORK_ROUNDS,
            "goals": [g for g, _ in GOALS], "tasks": tasks}

def canonical_bytes(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()

def digest(obj):
    return hashlib.sha256(canonical_bytes(obj)).hexdigest()

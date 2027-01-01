"""Faithful Python port of Zero's four hashed-perceptron heads (engine/experts.rs).

Everything here mirrors experts.rs line for line: the FNV-1a featurizer, the
f32 exp approximation, the softmax cross-entropy SGD with its exact learning
rate schedule, and the four heads (route 5, danger 2, privacy 2, intent 8).
f32 arithmetic is kept via numpy.float32 so predictions can be compared with
the Rust binary case by case.
"""
import json, warnings, numpy as np
warnings.filterwarnings('ignore', category=RuntimeWarning)

F32 = np.float32
FEATURES = 4096
N_CLASSES = {"route": 5, "danger": 2, "privacy": 2, "intent": 8}
HEADS = ["route", "danger", "privacy", "intent"]

def normalize(s):
    out = []
    for ch in s:
        o = ord(ch)
        if 0x064B <= o <= 0x0652 or o == 0x0640:
            continue
        if ch in "أإآ":
            out.append("ا")
        elif ch == "ى":
            out.append("ي")
        elif ch == "ة":
            out.append("ه")
        else:
            out.append(ch.lower())
    return "".join(out)

def _is_alnum(c):
    return c.isalnum()

def fnv1a(s):
    h = np.uint64(0xcbf29ce484222325)
    for b in s.encode("utf-8"):
        h = np.uint64(h ^ np.uint64(b))
        h = np.uint64(h * np.uint64(0x100000001b3))
    return int(h) % FEATURES

def featurize(text):
    t = normalize(text)
    words = [w for w in _split_non_alnum(t) if w]
    acc = {}
    def add(key, v):
        k = fnv1a(key)
        acc[k] = acc.get(k, F32(0.0)) + F32(v)
    for w in words:
        add("w:" + w, 1.0)
        if len(w) >= 3:
            for i in range(len(w) - 2):
                add("c:" + w[i:i+3], 0.35)
    for i in range(len(words) - 1):
        add("b:%s %s" % (words[i], words[i+1]), 0.8)
    add("len:%d" % min(len(words), 12), 0.6)
    norm = np.sqrt(sum(float(v) * float(v) for v in acc.values()))
    norm = max(norm, 1.0)
    feats = sorted(((k, F32(float(v) / norm)) for k, v in acc.items()))
    return feats

def _split_non_alnum(t):
    out, cur = [], []
    for ch in t:
        if _is_alnum(ch):
            cur.append(ch)
        else:
            if cur:
                out.append("".join(cur)); cur = []
    if cur:
        out.append("".join(cur))
    return out

def exp_approx(x):
    """The Rust exp() approximation, in f32, step for step."""
    x = F32(x)
    if x < F32(-30.0):
        return F32(0.0)
    if x > F32(30.0):
        return F32(1.0686475e13)
    kf = F32(x * F32(1.4426950408889634))  # LOG2_E
    k = int(np.floor(kf + F32(0.5))) if kf >= 0 else int(np.ceil(kf - F32(0.5)))
    r = F32(x - F32(k) * F32(0.6931471805599453))
    s = F32(1.0); term = F32(1.0)
    for i in range(1, 9):
        term = F32(term * F32(r / F32(i)))
        s = F32(s + term)
    return F32(s * np.float32(np.frombuffer(np.uint32((k + 127) << 23).tobytes(), dtype=np.float32)[0]))

class Head:
    def __init__(self, classes):
        self.c = classes
        self.w = np.zeros((classes, FEATURES), dtype=F32)
        self.b = np.zeros(classes, dtype=F32)

    def scores(self, feats):
        s = self.b.copy()
        if feats:
            idx = np.array([f for f, _ in feats])
            val = np.array([v for _, v in feats], dtype=F32)
            s = s + self.w[:, idx] @ val
        return s

    def predict(self, feats):
        s = self.scores(feats)
        best = int(np.argmax(s))
        mx = s[best]
        tot = F32(sum(exp_approx(F32(x - mx)) for x in s))
        return best, float(F32(1.0) / tot)

    def train(self, data, epochs=10, lr=0.9):
        for epoch in range(epochs):
            rate = F32(lr / (1.0 + epoch * 0.35))
            for feats, label in data:
                s = self.scores(feats)
                mx = max(float(x) for x in s)
                exps = np.array([float(exp_approx(F32(x - mx))) for x in s], dtype=F32)
                tot = F32(sum(exps))
                for c in range(self.c):
                    p = F32(exps[c] / tot)
                    g = F32(F32(1.0 if c == label else 0.0) - p) * rate
                    if abs(float(g)) < 1e-6:
                        continue
                    self.b[c] = F32(self.b[c] + F32(g * F32(0.1)))
                    for f, v in feats:
                        self.w[c, f] = F32(self.w[c, f] + F32(g * v))

class Experts:
    def __init__(self):
        self.heads = {k: Head(N_CLASSES[k]) for k in HEADS}

    def train(self, train):
        feats = [featurize(e["text"]) for e in train]
        for k in HEADS:
            data = list(zip(feats, [int(e["private"] if k == "privacy" else e[k]) for e in train]))
            self.heads[k].train(data)

    def decide_raw(self, feats):
        r, conf = self.heads["route"].predict(feats)
        d, _ = self.heads["danger"].predict(feats)
        p, _ = self.heads["privacy"].predict(feats)
        i, _ = self.heads["intent"].predict(feats)
        return r, d, p, i, conf

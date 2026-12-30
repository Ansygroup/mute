#!/usr/bin/env python3
"""Zero graph memory + confidence routing (original, local only).

Idea class only: knowledge-graph memory, confidence-based routing to
specialised internal derivatives, and device-tier fit. No code,
prompts, weights or formats copied from linger/graphify/FutureAGI or
any other project; this is a small stdlib-only implementation written
for Mute / Zero / Mute Phone.

What it does
------------
1. Graph memory -- documents and explicit facts become nodes; entities
   mentioned in a document become nodes too, linked by weighted,
   confidence-carrying edges with provenance. Retrieval seeds from an
   inverted index, then propagates score over 1-2 graph hops with
   decay and degree normalisation, so a query can reach a document
   through a shared entity even when it shares no words with it.
2. Confidence routing -- a query is scored against a registry of
   internal Zero derivatives (core, security, code, media, game,
   research, creative, phone, data). Evidence = weighted keyword hits
   plus the types/tags of retrieved graph nodes. The router reports a
   calibrated-ish confidence and margin; low confidence or a close
   margin escalates to big Zero / adds a coordinating secondary
   instead of guessing.
3. Device-tier fit -- each derivative declares size and RAM needs.
   Given a device profile and what is already downloaded, the router
   keeps the answer on-device when it fits, recommends downloading
   only the one needed derivative, or falls back to remote big Zero.
   A greedy value-density planner picks the best derivative subset
   for a storage budget (core is mandatory): the small user Zero
   never downloads all derivatives.

Honest limits: entity extraction is regex/heuristic, scoring is term
evidence not embeddings, confidence is a hand-shaped logistic of
coverage/margin (not trained calibration), derivative sizes/latencies
in the registry are planning estimates, not measured model sizes.
Stdlib only, no network, no secrets, never executes ingested content.
"""
import argparse, json, math, os, random, re, statistics, sys, time
from collections import Counter, defaultdict

STOP = set("""the a an and or of to in for on with is are be this that it as
at by from how what why when where which who can i you we my me do does
not no yes if then than into about over under per via use using used
في من إلى على أن إن ما لا هو هي كان يكون هذا هذه ذلك مع عن بعد قبل عند لدى""".split())
TOKEN_RE = re.compile(r"[^\W_]+(?:[-'][^\W_]+)?", re.UNICODE)
ENTITY_RE = re.compile(
    r"\b(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}|[a-z]+(?:_[a-z0-9]+)+|"
    r"[a-z]+(?:[A-Z][a-z]+)+|[A-Z]{2,}[0-9]*)\b")
SECRET_RE = re.compile(r"(^\.env($|\.)|secret|credential|\.pem$|\.key$|"
                       r"id_rsa|id_ed25519|\.p12$|\.keystore$)", re.I)


def stem(w):
    for suf in ("ing", "edly", "ed", "es", "s"):
        if len(w) > len(suf) + 3 and w.endswith(suf):
            return w[: -len(suf)]
    return w


def tokens(text):
    return [stem(t.lower()) for t in TOKEN_RE.findall(text or "")
            if len(t) > 1 and t.lower() not in STOP]


# ---------------------------------------------------------------- graph
class Graph:
    """Nodes: id -> {kind,label,text,tags,conf,ts,source}
    Edges: adjacency id -> {other: [weight, conf, rel]} (undirected
    for retrieval; direction kept in the stored rel label)."""

    def __init__(self):
        self.nodes, self.adj, self.index = {}, {}, defaultdict(set)
        self.counts = {}
        self.term_df = Counter()

    def _index_node(self, nid, text):
        self.counts[nid] = Counter(tokens(text))
        for t in set(tokens(text)):
            if nid not in self.index[t]:
                self.index[t].add(nid)
                self.term_df[t] += 1

    def add_node(self, nid, kind, label, text="", tags=(), conf=1.0,
                 ts=0, source=""):
        old = self.nodes.get(nid)
        if old:  # re-ingest replaces text; edges survive
            for t in set(tokens(old["label"] + " " + old["text"])):
                self.index[t].discard(nid)
                self.term_df[t] -= 1
        self.nodes[nid] = {"kind": kind, "label": label, "text": text,
                           "tags": list(tags), "conf": conf, "ts": ts,
                           "source": source}
        self.adj.setdefault(nid, {})
        self._index_node(nid, label + " " + text + " " + " ".join(tags))
        return nid

    def add_edge(self, a, b, rel="related", weight=1.0, conf=1.0):
        if a == b or a not in self.nodes or b not in self.nodes:
            return
        for x, y in ((a, b), (b, a)):
            cur = self.adj[x].get(y)
            if cur is None or weight * conf > cur[0] * cur[1]:
                self.adj[x][y] = [weight, conf, rel]

    def add_fact(self, subj, rel, obj, conf=0.9, source="fact", ts=0):
        s = self.add_node("ent:" + subj.lower(), "entity", subj,
                          conf=conf, ts=ts, source=source) \
            if "ent:" + subj.lower() not in self.nodes else \
            "ent:" + subj.lower()
        o = self.add_node("ent:" + obj.lower(), "entity", obj,
                          conf=conf, ts=ts, source=source) \
            if "ent:" + obj.lower() not in self.nodes else \
            "ent:" + obj.lower()
        self.add_edge(s, o, rel, 1.0, conf)
        return s, o

    def add_document(self, doc_id, title, text, kind="document",
                     tags=(), conf=1.0, ts=0, source=""):
        nid = self.add_node(doc_id, kind, title, text, tags, conf, ts,
                            source)
        ents = []
        for m in ENTITY_RE.findall(title + "\n" + text[:6000]):
            name = m.strip()
            if len(name) < 3 or name.lower() in STOP:
                continue
            eid = "ent:" + name.lower()
            if eid not in self.nodes:
                self.add_node(eid, "entity", name, conf=0.7, ts=ts,
                              source="extracted")
            self.add_edge(nid, eid, "mentions", 0.8, 0.7)
            ents.append(eid)
        # co-mention edges, capped so hubs do not explode the graph
        uniq = list(dict.fromkeys(ents))[:24]
        for i, a in enumerate(uniq):
            for b in uniq[i + 1:]:
                self.add_edge(a, b, "co-mentioned", 0.35, 0.6)
        return nid

    def _idf(self, t):
        n = max(1, len(self.nodes))
        return math.log(1.0 + n / (1.0 + self.term_df.get(t, 0)))

    def retrieve(self, query, k=8, hops=2, kinds=None):
        """Seed by term evidence, propagate over the graph, rank.
        Returns [{id,kind,label,score,via}] best first."""
        q = tokens(query)
        if not q:
            return []
        seed = defaultdict(float)
        for t in q:
            for nid in self.index.get(t, ()):
                node = self.nodes[nid]
                tf = self.counts.get(nid, {}).get(t, 0)
                seed[nid] += self._idf(t) ** 2 * (1.0 + math.log1p(tf)) \
                    * node["conf"]
        scores = dict(seed)
        frontier = dict(seed)
        for hop in range(hops):
            decay = 0.55 ** (hop + 1)
            nxt = defaultdict(float)
            for nid, sc in frontier.items():
                deg = max(1, len(self.adj.get(nid, {})))
                for other, (w, conf, _rel) in \
                        self.adj.get(nid, {}).items():
                    gain = sc * decay * w * conf / math.sqrt(deg)
                    if gain > 1e-4:
                        nxt[other] += gain
            for nid, gain in nxt.items():
                scores[nid] = scores.get(nid, 0.0) + gain
            frontier = nxt
            if not frontier:
                break
        out = []
        for nid, sc in scores.items():
            node = self.nodes[nid]
            if kinds and node["kind"] not in kinds:
                continue
            out.append({"id": nid, "kind": node["kind"],
                        "label": node["label"], "tags": node["tags"],
                        "score": round(sc, 4),
                        "via": "term" if nid in seed else "graph"})
        out.sort(key=lambda r: -r["score"])
        return out[:k]

    def pack(self, query, char_budget=4000, k=8):
        """Compact context pack from the retrieved subgraph, with the
        full-corpus size it replaces (context-reduction evidence)."""
        hits = self.retrieve(query, k=k, kinds={"document"})
        lines, used = [], 0
        for h in hits:
            node = self.nodes[h["id"]]
            snippet = re.sub(r"\s+", " ", node["text"])[:600]
            line = f"- [{h['kind']}] {h['label']}: {snippet}"
            if used + len(line) > char_budget and lines:
                break
            lines.append(line)
            used += len(line) + 1
        full = sum(len(n["label"]) + len(n["text"])
                   for n in self.nodes.values())
        return {"pack": "\n".join(lines), "pack_chars": used,
                "full_chars": full,
                "reduction": round(1 - used / full, 4) if full else 0.0,
                "hits": hits}

    def stats(self):
        edges = sum(len(v) for v in self.adj.values()) // 2
        blob = json.dumps(self.to_json())
        return {"nodes": len(self.nodes), "edges": edges,
                "terms": len(self.index),
                "serialized_bytes": len(blob.encode())}

    def to_json(self):
        return {"nodes": self.nodes,
                "adj": {a: {b: v for b, v in nb.items()}
                        for a, nb in self.adj.items()}}

    @classmethod
    def from_json(cls, data):
        g = cls()
        for nid, n in data["nodes"].items():
            g.add_node(nid, n["kind"], n["label"], n["text"],
                       n.get("tags", ()), n.get("conf", 1.0),
                       n.get("ts", 0), n.get("source", ""))
        for a, nb in data["adj"].items():
            for b, (w, conf, rel) in nb.items():
                g.add_edge(a, b, rel, w, conf)
        return g

    def delta_since(self, ts):
        """Nodes changed after ts -- the small<->big sync unit. Only
        graph structure/text the user already stored; caller owns
        consent/transport. Secret-looking labels are dropped."""
        keep = {nid: n for nid, n in self.nodes.items()
                if n["ts"] > ts and not SECRET_RE.search(n["label"])}
        adj = {a: {b: v for b, v in nb.items() if b in keep}
               for a, nb in self.adj.items() if a in keep}
        return {"since": ts, "nodes": keep, "adj": adj}


# ------------------------------------------------------------- routing
# Planning estimates only (size_mb / ram_mb / latency class), to be
# replaced by measured values when real derivative weights exist.
DERIVATIVES = {
    "core":     {"size_mb": 45,  "ram_mb": 256,  "tags": ["core"],
                 "kw": {"chat": 1, "answer": 1, "explain": 1,
                        "translate": 2, "summarise": 2, "summarize": 2,
                        "write": 1, "idea": 1, "plan": 1, "اشرح": 2, "لخص": 2, "ترجم": 2, "اكتب": 1, "فكرة": 1, "خطة": 1}},
    "security": {"size_mb": 60,  "ram_mb": 384,  "tags": ["security"],
                 "kw": {"security": 3, "vulnerability": 3, "exploit": 3,
                        "password": 2, "phishing": 3, "malware": 3,
                        "permission": 2, "encrypt": 3, "audit": 2,
                        "threat": 3, "injection": 3, "leak": 2, "أمان": 3, "امان": 3, "ثغرة": 3, "اختراق": 3, "تصيد": 3, "تشفير": 3, "تدقيق": 2, "تهديد": 3, "تسريب": 3, "صلاحيات": 2, "كلمة": 1}},
    "code":     {"size_mb": 90,  "ram_mb": 512,  "tags": ["code"],
                 "kw": {"code": 3, "function": 2, "bug": 3, "debug": 3,
                        "python": 3, "rust": 3, "compile": 3, "api": 2,
                        "refactor": 3, "test": 2, "repository": 2,
                        "repo": 2, "class": 2, "error": 1, "كود": 3, "برمجة": 3, "خطأ": 2, "أخطاء": 2, "صلح": 2, "دالة": 2, "بايثون": 3, "راست": 3, "مستودع": 2, "اختبار": 1}},
    "media":    {"size_mb": 140, "ram_mb": 768,  "tags": ["media"],
                 "kw": {"video": 3, "image": 3, "photo": 3, "audio": 3,
                        "voice": 2, "subtitle": 3, "clip": 2,
                        "document": 2, "pdf": 2, "transcribe": 3,
                        "render": 2, "فيديو": 3, "صورة": 3, "صور": 2, "صوت": 3, "تفريغ": 3, "مقطع": 2, "مستند": 2}},
    "game":     {"size_mb": 180, "ram_mb": 1024, "tags": ["game"],
                 "kw": {"game": 3, "level": 2, "player": 2, "3d": 3,
                        "sprite": 3, "physics": 2, "enemy": 2,
                        "quest": 3, "score": 1, "world": 1, "لعبة": 3, "ألعاب": 3, "مستوى": 2, "لاعب": 2, "فيزياء": 2, "مهمة": 2, "عالم": 1}},
    "research": {"size_mb": 70,  "ram_mb": 384,  "tags": ["research"],
                 "kw": {"research": 3, "paper": 3, "study": 2,
                        "evidence": 2, "compare": 1, "benchmark": 3,
                        "experiment": 3, "source": 1, "survey": 3, "بحث": 2, "أبحاث": 3, "دراسة": 2, "دليل": 2, "مقارنة": 1, "تجربة": 2, "مصدر": 1}},
    "creative": {"size_mb": 80,  "ram_mb": 512,  "tags": ["creative"],
                 "kw": {"design": 3, "logo": 3, "poster": 3,
                        "story": 2, "poem": 3, "brand": 2, "ui": 2,
                        "layout": 2, "color": 2, "colour": 2, "تصميم": 3, "شعار": 3, "ملصق": 3, "قصة": 2, "قصيدة": 3, "هوية": 2, "واجهة": 2, "ألوان": 2}},
    "phone":    {"size_mb": 55,  "ram_mb": 256,  "tags": ["phone"],
                 "kw": {"phone": 3, "screen": 2, "tap": 3, "app": 1,
                        "notification": 3, "battery": 2, "wake": 2,
                        "android": 3, "ios": 3, "device": 1, "جوال": 3, "هاتف": 3, "شاشة": 2, "نقر": 3, "إشعار": 3, "اشعار": 3, "بطارية": 2, "تطبيق": 1, "أندرويد": 3}},
    "data":     {"size_mb": 65,  "ram_mb": 384,  "tags": ["data"],
                 "kw": {"data": 2, "table": 2, "chart": 3, "csv": 3,
                        "spreadsheet": 3, "statistics": 3, "graph": 2,
                        "database": 3, "query": 2, "dataset": 3, "بيانات": 2, "جدول": 2, "إحصاء": 3, "احصاء": 3, "قاعدة": 2}},
}
DEVICES = {  # tier -> (ram_mb, storage_budget_mb for derivatives)
    "low_phone": (1024, 150), "phone": (3072, 400),
    "laptop": (8192, 1200), "big": (1 << 20, 1 << 20),
}


def _sigmoid(x):
    return 1.0 / (1.0 + math.exp(-x))


def route(query, graph=None, device="phone", downloaded=("core",),
          use_graph=True):
    """Score derivatives, apply confidence + device-tier rules.

    Returns primary, optional coordinating secondary, confidence,
    margin, where it runs (on_device / download / remote_big), and
    the evidence, so a wrong route is inspectable."""
    q = tokens(query)
    scores = {name: 0.0 for name in DERIVATIVES}
    evidence = defaultdict(list)
    for name, prof in DERIVATIVES.items():
        for t in q:
            w = prof["kw"].get(t)
            if w:
                scores[name] += w
                evidence[name].append(t)
    hits = []
    if graph is not None and use_graph:
        hits = graph.retrieve(query, k=6)
        total = sum(h["score"] for h in hits) or 1.0
        for h in hits:
            for name, prof in DERIVATIVES.items():
                if set(prof["tags"]) & set(h["tags"]):
                    gain = 2.0 * h["score"] / total
                    scores[name] += gain
                    evidence[name].append("graph:" + h["id"])
    ranked = sorted(scores.items(), key=lambda kv: -kv[1])
    (top, top_s), (second, second_s) = ranked[0], ranked[1]
    if top_s <= 0:
        top, top_s, second_s = "core", 0.0, 0.0
    margin = (top_s - second_s) / top_s if top_s else 0.0
    coverage = min(1.0, top_s / 6.0)
    confidence = _sigmoid(-1.6 + 2.2 * coverage + 1.8 * margin)
    if not any(not e.startswith("graph:") for e in evidence[top]):
        confidence = min(confidence, 0.4)  # graph echo is not intent
    confidence = round(confidence, 4)
    ram, budget = DEVICES.get(device, DEVICES["phone"])
    prof = DERIVATIVES[top]
    fits = prof["ram_mb"] <= ram and prof["size_mb"] <= budget
    if top in downloaded and prof["ram_mb"] <= ram:
        where = "on_device"
    elif fits:
        where = "download"      # only this one derivative, on demand
    else:
        where = "remote_big"    # too heavy for this tier: big Zero
    escalate = confidence < 0.45
    if escalate:
        where = "remote_big"  # big Zero decides; download nothing yet
    secondary = second if (second_s > 0 and margin < 0.35
                           and second != top) else None
    return {"primary": top, "secondary": secondary,
            "confidence": confidence, "margin": round(margin, 4),
            "escalate_big": escalate or where == "remote_big",
            "where": where, "device": device,
            "download_mb": prof["size_mb"] if where == "download" else 0,
            "scores": {k: round(v, 3) for k, v in ranked if v > 0},
            "evidence": {k: v for k, v in evidence.items() if v},
            "graph_hits": [h["id"] for h in hits]}


def plan_downloads(device="phone", usage=None):
    """Best derivative subset for the tier's storage budget: core
    mandatory, then greedy by expected-use value per MB. This is the
    'not all derivatives downloaded' planner."""
    usage = usage or {}
    ram, budget = DEVICES.get(device, DEVICES["phone"])
    chosen, spent = ["core"], DERIVATIVES["core"]["size_mb"]
    cands = []
    for name, prof in DERIVATIVES.items():
        if name == "core" or prof["ram_mb"] > ram:
            continue
        value = 1.0 + usage.get(name, 0)
        cands.append((value / prof["size_mb"], name))
    for _density, name in sorted(cands, reverse=True):
        size = DERIVATIVES[name]["size_mb"]
        if spent + size <= budget:
            chosen.append(name)
            spent += size
    return {"device": device, "budget_mb": budget, "chosen": chosen,
            "total_mb": spent,
            "skipped": [n for n in DERIVATIVES if n not in chosen],
            "all_mb": sum(p["size_mb"] for p in DERIVATIVES.values())}


# ------------------------------------------------- supplied graph / API
# Stateless per request (no graph state is written to disk here):
# callers pass facts/documents, or opt into source="skills" to build
# the graph from the local skills dir. Persistent small<->big sync
# (to_json/delta_since) still needs a consent + storage design.
SIDECARS = {  # derivative -> local sidecar files that exist today
    "core": ["zero_graph.py"], "security": [],
    "code": ["zero_repo.py", "zero_looped.py"],
    "media": ["zero_media_docs.py"], "game": ["zero_game3d.py"],
    "research": ["zero_research.py"], "creative": ["zero_creative.py"],
    "phone": ["zero_tools.py"], "data": [],
}


def measured_sidecar_bytes(skills_dir=None):
    """Real on-disk bytes of today's skill sidecars per derivative.
    This measures code that exists; it is NOT a model/weight size.
    size_mb in DERIVATIVES stays a labelled planning estimate."""
    skills_dir = skills_dir or os.path.dirname(os.path.abspath(__file__))
    out = {}
    for name, files in SIDECARS.items():
        total = 0
        for f in files:
            try:
                total += os.path.getsize(os.path.join(skills_dir, f))
            except OSError:
                pass
        out[name] = total or None
    return out


def graph_from_supplied(facts="", documents=""):
    """facts: lines 'subj|rel|obj'. documents: blocks split by a
    line '---', first line 'title | tag1,tag2', rest is body.
    Caps: 200 facts, 50 documents, 20k chars each. Secret-named
    titles are dropped, never ingested."""
    g, dropped = Graph(), 0
    for line in (facts or "").splitlines()[:200]:
        parts = [s.strip() for s in line.split("|")]
        if len(parts) == 3 and all(parts):
            if SECRET_RE.search(parts[0]) or SECRET_RE.search(parts[2]):
                dropped += 1
                continue
            g.add_fact(parts[0][:200], parts[1][:80], parts[2][:200])
    blocks = re.split(r"(?m)^---\s*$", documents or "")
    for i, block in enumerate(blocks[:50]):
        block = block.strip()
        if not block:
            continue
        head, _, body = block.partition("\n")
        title, _, tag_s = head.partition("|")
        title = title.strip()[:200] or f"document {i}"
        if SECRET_RE.search(title):
            dropped += 1
            continue
        tags = [s.strip() for s in tag_s.split(",") if s.strip()][:8]
        g.add_document(f"doc:{i}", title, body.strip()[:20000],
                       tags=tags, source="supplied")
    return g, dropped


def status(skills_dir=None):
    return {"ok": True, "available": True, "local_only": True,
            "model": "Zero",
            "skills": ["graph-memory", "graph-route"],
            "endpoints": ["POST /api/skills/graph-route",
                          "POST /api/skills/graph-memory",
                          "POST /api/skills/graph-plan"],
            "derivatives": list(DERIVATIVES),
            "devices": list(DEVICES),
            "size_basis": "size_mb/ram_mb are planning estimates, "
                          "not measured model sizes; "
                          "measured_sidecar_bytes is real code size",
            "measured_sidecar_bytes": measured_sidecar_bytes(skills_dir),
            "note": "original stdlib graph memory + confidence "
                    "routing; stateless per request, nothing stored, "
                    "no network, secret-named input dropped"}


def api_route(query, device="phone", downloaded=("core",), facts="",
              documents="", source="supplied", skills_dir=None):
    if device not in DEVICES:
        return {"ok": False, "error": f"unknown device: {device}",
                "devices": list(DEVICES)}
    unknown = [d for d in downloaded if d not in DERIVATIVES]
    if unknown:
        return {"ok": False, "error": f"unknown derivatives: {unknown}",
                "derivatives": list(DERIVATIVES)}
    if source == "skills":
        g, _cases = real_local(
            skills_dir or os.path.dirname(os.path.abspath(__file__)))
        dropped = 0
    elif source == "none":
        g, dropped = None, 0
    else:
        g, dropped = graph_from_supplied(facts, documents)
        if not g.nodes:
            g = None
    out = route(query, g, device=device, downloaded=tuple(downloaded))
    out.update({"ok": True, "model": "Zero", "source": source,
                "graph_nodes": len(g.nodes) if g else 0,
                "dropped_secret_named": dropped,
                "size_basis": "download_mb is a planning estimate, "
                              "not a measured model size"})
    return out


def api_memory(query, facts="", documents="", budget=4000):
    g, dropped = graph_from_supplied(facts, documents)
    if not g.nodes:
        return {"ok": False,
                "error": "no facts/documents supplied (stateless: "
                         "pass facts lines subj|rel|obj and/or "
                         "documents blocks)"}
    budget = max(200, min(int(budget or 4000), 50000))
    return {"ok": True, "model": "Zero",
            "hits": g.retrieve(query, k=8),
            "pack": g.pack(query, char_budget=budget),
            "graph": g.stats(), "dropped_secret_named": dropped}


def api_plan(device="phone", usage=""):
    if device not in DEVICES:
        return {"ok": False, "error": f"unknown device: {device}",
                "devices": list(DEVICES)}
    parsed = {}
    for part in (usage or "").split(","):
        name, _, n = part.strip().partition(":")
        if name in DERIVATIVES and n.strip().isdigit():
            parsed[name] = int(n)
    out = plan_downloads(device, parsed)
    out.update({"ok": True, "model": "Zero",
                "size_basis": "budget/total/all MB are planning "
                              "estimates, not measured model sizes",
                "measured_sidecar_bytes": measured_sidecar_bytes()})
    return out


# ---------------------------------------------------------------- bench
DOMAIN_WORDS = {
    "security": "vulnerability exploit phishing malware encrypt audit "
                "threat password permission leak injection".split(),
    "code": "function bug debug python rust compile refactor class "
            "repository api test error".split(),
    "media": "video image photo audio subtitle clip transcribe pdf "
             "render voice document".split(),
    "game": "game level player sprite physics enemy quest world "
            "score 3d".split(),
    "research": "research paper study evidence benchmark experiment "
                "survey source compare".split(),
    "data": "table chart csv spreadsheet statistics database dataset "
            "query graph data".split(),
}
FILLER = ("local fast light small user device memory context result "
          "check report daily weekly simple clear").split()


def synthetic(seed=20261229, docs_per=40, queries_per=20):
    rng = random.Random(seed)
    g, truth = Graph(), {}
    for domain, words in DOMAIN_WORDS.items():
        for i in range(docs_per):
            body = " ".join(rng.choice(words) for _ in range(14)) + " " \
                + " ".join(rng.choice(FILLER) for _ in range(10))
            did = f"syn:{domain}:{i}"
            g.add_document(did, f"{domain} note {i}", body,
                           tags=[domain], ts=i)
            truth[did] = domain
    queries = []
    for domain, words in DOMAIN_WORDS.items():
        for _ in range(queries_per):
            q = " ".join(rng.sample(words, 3))
            queries.append((q, domain))
    # graph-only probes: query names an entity, answer doc shares no
    # query words but mentions the same entity (2-hop reachability)
    probes = []
    for i in range(30):
        ent = f"Zorblax{chr(97+i%26)}{chr(97+i//26)} Prime"
        g.add_document(f"probe:doc:{i}", f"field notes {i}",
                       f"{ent} finished quietly today",
                       tags=["research"], ts=100 + i)
        g.add_fact(ent, "belongs-to", f"rig{i} assembly", conf=0.95)
        probes.append((f"rig{i} assembly status", f"probe:doc:{i}"))
    return g, truth, queries, probes


def real_local(skills_dir):
    g = Graph()
    for name in sorted(os.listdir(skills_dir)):
        if SECRET_RE.search(name) or name == "zero_graph.py" \
                or not name.endswith((".py", ".md")):
            continue
        path = os.path.join(skills_dir, name)
        with open(path, encoding="utf-8", errors="ignore") as fh:
            text = fh.read(60000)
        tag = {"zero_repo.py": "code", "zero_research.py": "research",
               "zero_game3d.py": "game", "zero_media_docs.py": "media",
               "zero_creative.py": "creative",
               "zero_tools.py": "phone", "zero_looped.py": "code",
               "README.md": "core"}.get(name, "core")
        g.add_document("file:" + name, name, text, tags=[tag],
                       source="local-skills")
    cases = [  # (query, expected doc, expected derivative)
        ("repository map and compressed context pack",
         "file:zero_repo.py", "code"),
        ("3d game level player physics world",
         "file:zero_game3d.py", "game"),
        ("video document pdf transcribe subtitle",
         "file:zero_media_docs.py", "media"),
        ("research benchmark experiment evidence paper",
         "file:zero_research.py", "research"),
        ("design logo poster story creative template",
         "file:zero_creative.py", "creative"),
        ("phone screen tap notification battery wake",
         "file:zero_tools.py", "phone"),
        ("debug python function bug in the repository",
         "file:zero_repo.py", "code"),
        ("security audit vulnerability password leak",
         None, "security"),
        ("csv spreadsheet chart statistics dataset",
         None, "data"),
        ("explain and summarise this idea simply", None, "core"),
    ]
    return g, cases


def _latency(fn, items):
    times = []
    for it in items:
        t0 = time.perf_counter()
        fn(it)
        times.append((time.perf_counter() - t0) * 1000)
    times.sort()
    return {"p50_ms": round(statistics.median(times), 3),
            "p95_ms": round(times[int(0.95 * (len(times) - 1))], 3),
            "max_ms": round(times[-1], 3), "n": len(times)}


def bench(skills_dir):
    out = {"skill": "zero_graph", "date": "2026-12-29",
           "note": "synthetic + real local skills dir; derivative "
                   "sizes are planning estimates"}
    g, truth, queries, probes = synthetic()
    route_ok = route_kw_ok = recall5 = 0
    for q, domain in queries:
        if route(q, g)["primary"] == domain:
            route_ok += 1
        if route(q, None)["primary"] == domain:
            route_kw_ok += 1
        hits = g.retrieve(q, k=5, kinds={"document"})
        if any(truth.get(h["id"]) == domain for h in hits):
            recall5 += 1
    probe_graph = probe_flat = 0
    for q, want in probes:
        if want in [h["id"] for h in g.retrieve(q, k=5, kinds={"document"})]:
            probe_graph += 1
        if want in [h["id"] for h in g.retrieve(q, k=5, hops=0, kinds={"document"})]:
            probe_flat += 1
    rng = random.Random(seed + 1) if False else random.Random(7)
    noisy_ok = noisy_n = 0
    domains = list(DOMAIN_WORDS)
    for domain, words in DOMAIN_WORDS.items():
        for _ in range(20):
            other = rng.choice([d for d in domains if d != domain])
            q = " ".join(rng.sample(words, 3)
                         + rng.sample(DOMAIN_WORDS[other], 2))
            noisy_n += 1
            noisy_ok += route(q, g)["primary"] == domain
    packs = [g.pack(q) for q, _ in queries[:30]]
    out["synthetic"] = {
        "docs": len(truth), "queries": len(queries),
        "route_accuracy_graph": round(route_ok / len(queries), 4),
        "route_accuracy_keyword_only": round(route_kw_ok / len(queries), 4),
        "route_accuracy_noisy_3plus2": round(noisy_ok / noisy_n, 4),
        "noisy_queries": noisy_n,
        "retrieval_domain_recall_at_5": round(recall5 / len(queries), 4),
        "graph_probe_doc_recall_at_5": round(probe_graph / len(probes), 4),
        "flat_probe_doc_recall_at_5_no_hops": round(probe_flat / len(probes), 4),
        "context_reduction_mean": round(
            statistics.mean(p["reduction"] for p in packs), 4),
        "pack_chars_mean": round(
            statistics.mean(p["pack_chars"] for p in packs), 1),
        "full_chars": packs[0]["full_chars"],
        "graph": g.stats(),
        "route_latency": _latency(lambda q: route(q, g),
                                  [q for q, _ in queries]),
        "retrieve_latency": _latency(lambda q: g.retrieve(q, k=5),
                                     [q for q, _ in queries]),
    }
    rg, cases = real_local(skills_dir)
    doc_ok = doc_n = route_ok_r = 0
    for q, want_doc, want_route in cases:
        if want_doc:
            doc_n += 1
            if want_doc in [h["id"] for h in
                            rg.retrieve(q, k=3, kinds={"document"})]:
                doc_ok += 1
        if route(q, rg)["primary"] == want_route:
            route_ok_r += 1
    rpacks = [rg.pack(q) for q, _, _ in cases]
    out["real_local"] = {
        "dir": skills_dir, "cases": len(cases),
        "doc_recall_at_3": f"{doc_ok}/{doc_n}",
        "route_accuracy": f"{route_ok_r}/{len(cases)}",
        "context_reduction_mean": round(
            statistics.mean(p["reduction"] for p in rpacks), 4),
        "graph": rg.stats(),
        "route_latency": _latency(lambda c: route(c[0], rg), cases),
    }
    ar_cases = [  # implementer-authored, not field accuracy
        ("صلح خطأ في كود بايثون", "code"),
        ("دقق ثغرة تسريب وتهديد تصيد", "security"),
        ("فرغ فيديو وصورة ومستند", "media"),
        ("صمم لعبة مستوى ولاعب وفيزياء", "game"),
        ("ابحث في دراسة ودليل وتجربة", "research"),
        ("صمم شعار وملصق وهوية", "creative"),
        ("نقر شاشة الجوال وإشعار البطارية", "phone"),
        ("جدول بيانات وإحصاء", "data"),
        ("اشرح ولخص الفكرة", "core"),
    ]
    out["arabic_route_authored"] = {
        "cases": len(ar_cases),
        "correct": sum(route(q)["primary"] == want
                       for q, want in ar_cases),
        "note": "implementer-authored keyword cases, synthetic"}
    out["measured_sidecar_bytes"] = measured_sidecar_bytes(skills_dir)
    out["device_plans"] = {tier: plan_downloads(tier)
                           for tier in DEVICES if tier != "big"}
    out["route_examples"] = [
        route("debug this python function, it throws an error", rg),
        route("make a 3d game level with enemies", rg,
              device="low_phone"),
        route("something vague please", rg),
        route("audit the password leak and phishing threat", rg,
              downloaded=("core", "security")),
    ]
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("route"); r.add_argument("query")
    r.add_argument("--device", default="phone")
    r.add_argument("--downloaded", default="core")
    p = sub.add_parser("plan"); p.add_argument("--device", default="phone")
    b = sub.add_parser("bench")
    b.add_argument("--skills-dir",
                   default=os.path.dirname(os.path.abspath(__file__)))
    b.add_argument("--out", default="")
    d = sub.add_parser("demo")
    sub.add_parser("status")
    gr = sub.add_parser("graph-route")
    gr.add_argument("--query", required=True)
    gr.add_argument("--device", default="phone")
    gr.add_argument("--downloaded", default="core")
    gr.add_argument("--facts", default="")
    gr.add_argument("--documents", default="")
    gr.add_argument("--source", default="supplied",
                    choices=("supplied", "skills", "none"))
    gm = sub.add_parser("graph-memory")
    gm.add_argument("--query", required=True)
    gm.add_argument("--facts", default="")
    gm.add_argument("--documents", default="")
    gm.add_argument("--budget", type=int, default=4000)
    gp = sub.add_parser("graph-plan")
    gp.add_argument("--device", default="phone")
    gp.add_argument("--usage", default="")
    args = ap.parse_args(argv)
    if args.cmd == "status":
        print(json.dumps(status(), ensure_ascii=False)); return 0
    if args.cmd == "graph-route":
        print(json.dumps(api_route(
            args.query, args.device,
            tuple(s for s in args.downloaded.split(",") if s),
            args.facts, args.documents, args.source),
            ensure_ascii=False)); return 0
    if args.cmd == "graph-memory":
        print(json.dumps(api_memory(args.query, args.facts,
                                    args.documents, args.budget),
                         ensure_ascii=False)); return 0
    if args.cmd == "graph-plan":
        print(json.dumps(api_plan(args.device, args.usage),
                         ensure_ascii=False)); return 0
    if args.cmd == "route":
        print(json.dumps(route(args.query, device=args.device,
                               downloaded=tuple(
                                   args.downloaded.split(","))),
                         indent=1))
    elif args.cmd == "plan":
        print(json.dumps(plan_downloads(args.device), indent=1))
    elif args.cmd == "bench":
        result = bench(args.skills_dir)
        print(json.dumps(result, indent=1))
        if args.out:
            with open(args.out, "w", encoding="utf-8") as fh:
                json.dump(result, fh, indent=1)
    elif args.cmd == "demo":
        g, _t, _q, _p = synthetic(docs_per=5, queries_per=2)
        print(json.dumps({"stats": g.stats(),
                          "pack": g.pack("python bug debug"),
                          "route": route("python bug debug", g)},
                         indent=1, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())

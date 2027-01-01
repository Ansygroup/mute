#!/usr/bin/env python3
"""Zero small<->big sync prototype (original, stdlib only, local).

Closes the zero_graph gap: that module is stateless per request.
This standalone prototype adds (1) a persisted graph and (2) a
delta-sync protocol. It does not import or edit zero_graph.

Storage choice: stdlib sqlite3, justified
-----------------------------------------
- One portable file (phone + laptop), no server, no dependency.
- Transactional upserts + indexes: adding one node does not rewrite
  the whole graph (JSONL/JSON would rewrite or risk torn lines).
- WAL + synchronous=FULL: a crash mid-write keeps the last commit.
- Tombstones, watermarks and seen-delta ids are just rows, so
  conflict/version state survives restart with the graph itself.
Cost: slightly more code than JSONL and an opaque binary file;
mitigated by stats()/full_export_local() for inspection (local only).

What may leave the device (and only with consent)
--------------------------------------------------
ONLY, per allowlisted domain tag: bucketed aggregate counts,
bucketed mean-confidence, confidence deltas vs the last acked
baseline, and prototype term weights over an allowlisted public
vocabulary. Never: node ids, labels, text, precise timestamps,
device/user ids, non-allowlist tags/terms/relations. Groups with
support < k are suppressed. Counts are bucketed, values quantised.
This is risk reduction, not a proof of anonymity: a determined
attacker with side knowledge could still infer coarse activity
(e.g. "this device does a lot of security work"). See README.

Consent is fail-closed: missing / malformed / expired / wrong-scope
consent => export returns b"" (0 bytes) and the watermark does not
move. Preparing a delta does not advance the watermark; only an
explicit ack (commit_export) does, so a lost delta can be re-sent.

Version / conflict rules
------------------------
- Every local mutation bumps a persisted Lamport clock; nodes carry
  the clock value of their last change; deletes are tombstones.
- A delta carries schema v, base watermark, lamport, a coarse day
  bucket and a content-hash id. Receivers persist seen ids:
  re-applying the same delta is a no-op (idempotent).
- Per-key state (prototype / confidence / aggregate per tag) keeps
  (version, value_hash). Newer version wins; older is stale and
  ignored; equal version with a different value is a conflict,
  resolved deterministically by value_hash order on every device
  (same winner everywhere, no wall-clock trust).
- Inbound payloads are size-bounded and fully re-validated against
  allowlists/ranges; anything malformed is rejected whole.
"""
import hashlib, json, math, os, re, sqlite3, time
from collections import Counter, defaultdict

SCHEMA_V = 1
ALLOWED_TAGS = ("core", "security", "code", "media", "game",
                "research", "creative", "phone", "data")
ALLOWED_RELS = ("mentions", "related", "belongs-to", "co-mentioned")
ALLOWED_KINDS = ("document", "entity", "fact", "prototype")
# Public domain vocabulary: the ONLY terms a prototype may carry.
# Arabic terms are stored in NORMALISED form (see _normalise_token):
# diacritics/tatweel stripped, alef/ya/ta-marbuta variants folded,
# definite-article clitic removed -- so "كلمة المرور" -> كلمه + مرور.
VOCAB = {
    "security": "vulnerability exploit phishing malware encrypt audit threat password permission leak injection كلمه مرور تشفير اختراق امان ثغره تصيد اذن تسريب حقن".split(),
    "code": "function bug debug python rust compile refactor class repository api test error داله خطا تصحيح برمجه مترجم مستودع اختبار".split(),
    "media": "video image photo audio subtitle clip transcribe pdf render voice document فيديو صوره صوت ترجمه مقطع نسخ".split(),
    "game": "game level player sprite physics enemy quest world score sprite لعبه مستوي لاعب عدو مهمه عالم نتيجه".split(),
    "research": "research paper study evidence benchmark experiment survey source compare بحث دراسه دليل تجربه مصدر مقارنه".split(),
    "data": "table chart csv spreadsheet statistics database dataset query graph جدول احصاء قاعده بيانات استعلام".split(),
    "core": "explain summarise translate write idea plan answer chat اشرح لخص ترجم اكتب فكره خطه اجب".split(),
    "creative": "design logo poster story poem brand layout colour تصميم شعار قصه قصيده علامه تخطيط لون".split(),
    "phone": "phone screen tap notification battery wake android ios device هاتف شاشه اشعار بطاريه جهاز اندرويد".split(),
}
VOCAB_ALL = {t for v in VOCAB.values() for t in v}
TOKEN_RE = re.compile(r"[^\W_]+", re.UNICODE)
SCOPES = ("aggregates", "prototypes", "confidence")
DEFAULT_MAX_DELTA = 8192
HARD_MAX_DELTA = 65536
K_FLOOR = 3                 # k-anonymity floor: caller cannot lower it
MAX_LAMPORT_JUMP = 1_000_000  # inbound lamport may not jump further
                              # ahead of the local clock (anti-poison)
BUCKETS = (3, 5, 10, 25, 50, 100, 250, 500)
RESERVED_PREFIX = "proto:"  # prototype node ids: internal namespace

_AR_MARKS = re.compile(r"[\u064b-\u065f\u0670\u0640]")  # harakat+tatweel
_AR_FOLD = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا",
                          "ى": "ي", "ة": "ه", "ؤ": "و", "ئ": "ي"})


def _normalise_token(t):
    """Arabic-aware folding so search/routing/prototypes match across
    diacritics, tatweel, alef/ya/ta-marbuta variants and the definite
    article (المرور/والتشفير -> مرور/تشفير). English tokens only lower."""
    if t.isascii():
        return t.lower()
    t = _AR_MARKS.sub("", t).translate(_AR_FOLD).lower()
    if t.startswith("وال") and len(t) > 5:
        t = t[3:]
    elif t.startswith("ال") and len(t) > 4:
        t = t[2:]
    return t


def _tokens(text):
    # Strip diacritics/tatweel BEFORE tokenising: combining marks are
    # not word characters, so they would split كَلِمَة into letters.
    clean = _AR_MARKS.sub("", text or "")
    return [t for t in (_normalise_token(x)
                        for x in TOKEN_RE.findall(clean))
            if len(t) > 1]


def _is_int(x):
    return type(x) is int          # bool is an int subclass: reject it


def _clamp_conf(conf):
    """Non-finite / non-numeric confidence fails safe to 0.0, never 1.0."""
    try:
        c = float(conf)
    except (TypeError, ValueError):
        return 0.0
    return max(0.0, min(1.0, c)) if math.isfinite(c) else 0.0


def _bucket(n):
    """Coarse count bucket: exact counts never leave the device."""
    for cap in (3, 5, 10, 25, 50, 100, 250):
        if n <= cap:
            return cap
    return 500


def _q(x, step=0.01):
    return int(round(max(-1.0, min(1.0, x)) / step))


def _hash(obj):
    return hashlib.sha256(json.dumps(
        obj, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


# ---------------------------------------------------------------- consent
class Consent:
    """Fail-closed consent. Default: nothing may leave the device."""
    __slots__ = ("granted", "scopes", "expires_at")

    def __init__(self, granted=False, scopes=(), expires_at=None):
        self.granted = granted is True
        self.scopes = frozenset(s for s in scopes if s in SCOPES)
        self.expires_at = expires_at

    def allows(self, scope, now=None):
        if not self.granted or scope not in self.scopes:
            return False
        if self.expires_at is not None:
            # Non-finite expiry (NaN/inf, e.g. via JSON NaN) must fail
            # closed, never become permanent consent.
            exp = self.expires_at
            if isinstance(exp, bool) or not isinstance(exp, (int, float)) \
                    or not math.isfinite(exp):
                return False
            at = time.time() if now is None else now
            if isinstance(at, bool) or not isinstance(at, (int, float)) \
                    or not math.isfinite(at):
                return False
            if float(exp) <= at:
                return False
        return True

    @classmethod
    def from_obj(cls, obj):
        """Anything malformed parses to no-consent, never to consent."""
        try:
            if not isinstance(obj, dict) or obj.get("granted") is not True:
                return cls()
            scopes = obj.get("scopes")
            if not isinstance(scopes, (list, tuple, set)):
                return cls()
            exp = obj.get("expires_at")
            if exp is not None and (isinstance(exp, bool)
                                    or not isinstance(exp, (int, float))
                                    or not math.isfinite(exp)):
                return cls()
            return cls(True, scopes, exp)
        except Exception:
            return cls()


NO_CONSENT = Consent()


# ------------------------------------------------------------------ store
class GraphStore:
    """Persisted graph in one sqlite file. Local text stays local."""

    def __init__(self, path):
        self.path = str(path)
        self.db = sqlite3.connect(self.path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
            CREATE TABLE IF NOT EXISTS nodes(
              id TEXT PRIMARY KEY, kind TEXT, label TEXT, text TEXT,
              tags TEXT, conf REAL, version INTEGER, tombstone INTEGER);
            CREATE TABLE IF NOT EXISTS edges(
              a TEXT, b TEXT, rel TEXT, weight REAL, conf REAL,
              version INTEGER, PRIMARY KEY(a,b,rel));
            CREATE TABLE IF NOT EXISTS seen_deltas(
              id TEXT PRIMARY KEY, lamport INTEGER);
            CREATE TABLE IF NOT EXISTS key_state(
              key TEXT PRIMARY KEY, version INTEGER, vhash TEXT,
              value TEXT);
            CREATE INDEX IF NOT EXISTS idx_nodes_ver ON nodes(version);
        """)
        self.db.commit()

    def close(self):
        self.db.close()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()

    # -- meta / clock -------------------------------------------------
    def _meta(self, k, default=None):
        r = self.db.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
        return r["v"] if r else default

    def _set_meta(self, k, v):
        self.db.execute("INSERT INTO meta(k,v) VALUES(?,?) "
                        "ON CONFLICT(k) DO UPDATE SET v=excluded.v",
                        (k, str(v)))

    @property
    def lamport(self):
        return int(self._meta("lamport", "0"))

    @property
    def watermark(self):
        """Conservative summary: min over per-scope watermarks.
        Kept for compatibility; per-scope values are authoritative."""
        return min(self.watermarks().values())

    def watermarks(self):
        """Per-scope acked lamport. A scope's watermark advances only
        when that scope was consented, fully sent (not trimmed) and
        nothing was k-suppressed -- so a partial-scope or trimmed ack
        can never delete unsent aggregates/prototypes/confidence."""
        legacy = int(self._meta("watermark", "0"))
        return {sc: max(legacy, int(self._meta(f"watermark:{sc}", "0")))
                for sc in SCOPES}

    def _bump(self):
        v = self.lamport + 1
        self._set_meta("lamport", v)
        return v

    # -- graph mutation ----------------------------------------------
    def add_node(self, nid, kind, label, text="", tags=(), conf=1.0):
        if kind not in ALLOWED_KINDS:
            raise ValueError(f"kind not allowed: {kind}")
        if str(nid).startswith(RESERVED_PREFIX):
            raise ValueError("id prefix 'proto:' is reserved for synced "
                             "prototypes, outside the user id space")
        tags = [t for t in tags if t in ALLOWED_TAGS][:8]
        with self.db:
            v = self._bump()
            self.db.execute(
                "INSERT INTO nodes VALUES(?,?,?,?,?,?,?,0) "
                "ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,"
                "label=excluded.label,text=excluded.text,"
                "tags=excluded.tags,conf=excluded.conf,"
                "version=excluded.version,tombstone=0",
                (nid, kind, label[:200], text[:20000],
                 json.dumps(tags), _clamp_conf(conf), v))
        return nid

    def add_document(self, doc_id, title, text, tags=(), conf=1.0):
        return self.add_node(doc_id, "document", title, text, tags, conf)

    def add_edge(self, a, b, rel="related", weight=1.0, conf=1.0):
        if rel not in ALLOWED_RELS or a == b:
            return False
        with self.db:
            v = self._bump()
            self.db.execute(
                "INSERT INTO edges VALUES(?,?,?,?,?,?) "
                "ON CONFLICT(a,b,rel) DO UPDATE SET "
                "weight=excluded.weight,conf=excluded.conf,"
                "version=excluded.version",
                (a, b, rel, float(weight), _clamp_conf(conf), v))
        return True

    def delete_node(self, nid):
        """Tombstone: versioned delete, survives reload, never exported
        as an id (only a bucketed aggregate may reflect it)."""
        with self.db:
            v = self._bump()
            cur = self.db.execute(
                "UPDATE nodes SET tombstone=1,version=? WHERE id=?",
                (v, nid))
        return cur.rowcount > 0

    def bulk_add_documents(self, docs):
        """One transaction / one clock bump per doc batch (bench load).
        docs: iterable of (id, title, text, tags, conf)."""
        n = 0
        with self.db:
            for doc_id, title, text, tags, conf in docs:
                if str(doc_id).startswith(RESERVED_PREFIX):
                    raise ValueError("id prefix 'proto:' is reserved")
                v = self._bump()
                tags = [t for t in tags if t in ALLOWED_TAGS][:8]
                self.db.execute(
                    "INSERT INTO nodes VALUES(?,?,?,?,?,?,?,0) "
                    "ON CONFLICT(id) DO UPDATE SET label=excluded.label,"
                    "text=excluded.text,tags=excluded.tags,"
                    "conf=excluded.conf,version=excluded.version,"
                    "tombstone=0",
                    (doc_id, "document", title[:200], text[:20000],
                     json.dumps(tags), _clamp_conf(conf), v))
                n += 1
        return n

    # -- reads ---------------------------------------------------------
    def nodes(self, include_tombstones=False, since=None):
        q = "SELECT * FROM nodes WHERE 1=1"
        args = []
        if not include_tombstones:
            q += " AND tombstone=0"
        if since is not None:
            q += " AND version>?"
            args.append(int(since))
        out = []
        for r in self.db.execute(q, args):
            d = dict(r)
            d["tags"] = json.loads(d["tags"])
            out.append(d)
        return out

    def stats(self):
        n = self.db.execute("SELECT COUNT(*) c FROM nodes "
                            "WHERE tombstone=0").fetchone()["c"]
        t = self.db.execute("SELECT COUNT(*) c FROM nodes "
                            "WHERE tombstone=1").fetchone()["c"]
        e = self.db.execute("SELECT COUNT(*) c FROM edges").fetchone()["c"]
        # db + WAL + shm: the main file alone understates size
        # before a checkpoint (measured bug caught in bench review).
        size = sum(os.path.getsize(self.path + suf)
                   for suf in ("", "-wal", "-shm")
                   if os.path.exists(self.path + suf))
        return {"nodes": n, "tombstones": t, "edges": e,
                "lamport": self.lamport, "watermark": self.watermark,
                "watermarks": self.watermarks(), "db_bytes": size}

    def full_export_local(self):
        """Full graph bytes. LOCAL inspection/bench baseline only;
        this is exactly what sync must never send."""
        data = {"nodes": self.nodes(include_tombstones=True),
                "edges": [dict(r) for r in
                          self.db.execute("SELECT * FROM edges")]}
        return json.dumps(data, sort_keys=True).encode()

    def content_hash(self):
        """Hash over node content INCLUDING text, plus edges."""
        return _hash({
            "n": [(d["id"], d["kind"], d["label"], d["text"], d["tags"],
                   d["conf"], d["tombstone"])
                  for d in sorted(self.nodes(include_tombstones=True),
                                  key=lambda d: d["id"])],
            "e": sorted((r["a"], r["b"], r["rel"], r["weight"], r["conf"])
                        for r in self.db.execute("SELECT * FROM edges"))})

    # -- retrieval / routing (local; prototypes boost by tag) ---------
    def _prototypes(self):
        out = {}
        for r in self.db.execute(
                "SELECT key,value FROM key_state WHERE key LIKE 'proto:%'"):
            out[r["key"][6:]] = json.loads(r["value"])  # [[term,w_q],...]
        return out

    def conf_adjustments(self):
        out = {}
        for r in self.db.execute(
                "SELECT key,value FROM key_state WHERE key LIKE 'conf:%'"):
            out[r["key"][5:]] = json.loads(r["value"]) / 100.0
        return out

    def retrieve(self, query, k=5):
        q = Counter(_tokens(query))
        if not q:
            return []
        protos = self._prototypes()
        tag_boost = defaultdict(float)
        for tag, terms in protos.items():
            for term, w_q in terms:
                if term in q:
                    tag_boost[tag] += (w_q / 100.0) * q[term]
        scored = []
        for d in self.nodes():
            if d["kind"] == "prototype":
                continue
            words = Counter(_tokens(d["label"] + " " + d["text"]))
            score = sum(min(q[t], words.get(t, 0)) for t in q) * d["conf"]
            score += sum(tag_boost.get(t, 0.0) for t in d["tags"])
            if score > 0:
                scored.append({"id": d["id"], "tags": d["tags"],
                               "score": round(score, 4)})
        scored.sort(key=lambda r: (-r["score"], r["id"]))
        return scored[:k]

    def route(self, query):
        """Domain routing from local docs + synced prototypes +
        synced confidence adjustments. No prototype and no local
        evidence => 'core' with low confidence (escalate), not a guess
        dressed up as certainty."""
        q = Counter(_tokens(query))
        scores = defaultdict(float)
        for tag, terms in self._prototypes().items():
            for term, w_q in terms:
                if term in q:
                    scores[tag] += (w_q / 100.0) * q[term]
        for d in self.nodes():
            if d["kind"] == "prototype":
                continue
            words = set(_tokens(d["label"] + " " + d["text"]))
            hit = len(set(q) & words)
            for t in d["tags"]:
                scores[t] += 0.25 * hit * d["conf"]
        for tag, adj in self.conf_adjustments().items():
            if scores.get(tag, 0) > 0:
                scores[tag] *= max(0.1, 1.0 + adj)
        if not scores or max(scores.values()) <= 0:
            return {"primary": "core", "confidence": 0.2,
                    "escalate_big": True, "scores": {}}
        ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))
        top, top_s = ranked[0]
        second_s = ranked[1][1] if len(ranked) > 1 else 0.0
        margin = (top_s - second_s) / top_s if top_s else 0.0
        conf = round(1.0 / (1.0 + math.exp(
            -(-1.2 + 1.8 * min(1.0, top_s / 3.0) + 1.5 * margin))), 4)
        return {"primary": top, "confidence": conf,
                "escalate_big": conf < 0.45,
                "scores": {k: round(v, 3) for k, v in ranked if v > 0}}


# ------------------------------------------------------------------- delta
class PreparedDelta:
    __slots__ = ("payload", "report", "_lamport", "_advance",
                 "_baseline", "_token")

    def __init__(self, payload, report, lamport, advance=None,
                 baseline=None, token=None):
        self.payload, self.report, self._lamport = payload, report, lamport
        self._advance = advance or {}    # scope -> watermark on ack
        self._baseline = baseline        # conf baseline tags actually sent
        self._token = token              # set only by prepare_delta


def _changed_aggregates(store, since, k):
    """Bucketed per-tag aggregates over nodes changed since watermark.
    Only allowlisted tags/kinds; groups under k suppressed."""
    groups = defaultdict(list)
    for d in store.nodes(since=since):
        if d["kind"] == "prototype":
            continue
        for t in d["tags"]:
            groups[(t, d["kind"])].append(d["conf"])
    agg, suppressed = [], 0
    for (tag, kind), confs in sorted(groups.items()):
        if len(confs) < k:
            suppressed += 1
            continue
        agg.append([tag, kind, _bucket(len(confs)),
                    _q(sum(confs) / len(confs))])
    return agg, suppressed


def _prototypes_from(store, since, k, top_terms=12):
    """Per-tag allowlist-vocab term weights from changed docs.
    A term needs support from >=k distinct docs; weight quantised."""
    per_tag_docs = defaultdict(int)
    term_docs = defaultdict(Counter)   # tag -> term -> doc count
    for d in store.nodes(since=since):
        if d["kind"] == "prototype":
            continue
        words = set(_tokens(d["label"] + " " + d["text"])) & VOCAB_ALL
        for t in d["tags"]:
            per_tag_docs[t] += 1
            for w in words & set(VOCAB.get(t, ())):
                term_docs[t][w] += 1
    proto, suppressed = [], 0
    for tag in sorted(per_tag_docs):
        support = per_tag_docs[tag]
        if support < k:
            suppressed += 1
            continue
        terms = [[w, _q(c / support)] for w, c in
                 sorted(term_docs[tag].items(),
                        key=lambda kv: (-kv[1], kv[0]))[:top_terms]
                 if c >= k]
        if terms:
            proto.append([tag, terms, _bucket(support)])
    return proto, suppressed


def _confidence_deltas(store, since, k):
    """Mean-conf change per tag vs last acked baseline (persisted
    locally, never sent). Quantised; tiny/unsupported deltas dropped."""
    groups = defaultdict(list)
    for d in store.nodes(since=since):
        if d["kind"] == "prototype":
            continue
        for t in d["tags"]:
            groups[t].append(d["conf"])
    baseline = {}
    raw = store._meta("conf_baseline")
    if raw:
        try:
            baseline = json.loads(raw)
        except ValueError:
            baseline = {}
    out, new_baseline, suppressed = [], dict(baseline), 0
    for tag in sorted(groups):
        confs = groups[tag]
        if len(confs) < k:
            suppressed += 1
            continue
        mean = sum(confs) / len(confs)
        delta_q = _q(mean - float(baseline.get(tag, mean)))
        new_baseline[tag] = round(mean, 4)
        if delta_q != 0:
            out.append([tag, delta_q, _bucket(len(confs))])
    return out, new_baseline, suppressed


def prepare_delta(store, consent=NO_CONSENT, max_bytes=DEFAULT_MAX_DELTA,
                  k=3, now=None):
    """Build a size-bounded anonymised delta. Consent fail-closed:
    no valid consent for any scope => payload b"" (0 bytes leave).
    Does NOT advance any watermark; call commit_export on peer ack.
    Each consented scope is computed from ITS OWN watermark, so a
    scope consented later still sees everything not yet acked for it.
    Priority when trimming to max_bytes: confidence > aggregates >
    prototypes (cheapest signal kept first); trimmed or k-suppressed
    scopes are held back on ack and re-send next time, never lost."""
    try:
        max_bytes = max(256, min(int(max_bytes), HARD_MAX_DELTA))
    except (TypeError, ValueError):
        max_bytes = DEFAULT_MAX_DELTA
    try:
        k = max(K_FLOOR, int(k))     # hard floor: k=1/0 cannot leak
    except (TypeError, ValueError, OverflowError):
        k = K_FLOOR
    if isinstance(now, bool) or not isinstance(now, (int, float)) \
            or not math.isfinite(now):
        now = time.time()
    wms = store.watermarks()
    report = {"consent": False, "bytes": 0, "suppressed_groups": 0,
              "trimmed": False, "dropped": {}, "held_back": [],
              "scopes": [], "watermarks": dict(wms),
              "base": min(wms.values()), "lamport": store.lamport}
    if consent is None or not isinstance(consent, Consent):
        consent = Consent.from_obj(consent)
    scopes = [sc for sc in SCOPES if consent.allows(sc, now)]
    if not scopes:
        return PreparedDelta(b"", report, store.lamport)
    report["scopes"] = scopes
    agg, sup1 = (_changed_aggregates(store, wms["aggregates"], k)
                 if "aggregates" in scopes else ([], 0))
    proto, sup2 = (_prototypes_from(store, wms["prototypes"], k)
                   if "prototypes" in scopes else ([], 0))
    conf, new_baseline, sup3 = (
        _confidence_deltas(store, wms["confidence"], k)
        if "confidence" in scopes else ([], None, 0))
    suppressed = {"aggregates": sup1, "prototypes": sup2,
                  "confidence": sup3}
    report["suppressed_groups"] = sup1 + sup2 + sup3
    body = {"v": SCHEMA_V, "kind": "zero-delta",
            "base": min(wms[sc] for sc in scopes),
            "lamport": store.lamport, "day": int(now // 86400),
            "agg": agg, "proto": proto, "conf": conf}
    report["base"] = body["base"]

    def encode(b):
        b = dict(b)
        b["id"] = _hash({kk: b[kk] for kk in
                         ("v", "base", "lamport", "agg", "proto", "conf")})[:32]
        return json.dumps(b, sort_keys=True,
                          separators=(",", ":")).encode()

    dropped = {"aggregates": 0, "prototypes": 0, "confidence": 0}
    payload = encode(body)
    # Trim deterministically until bounded: drop weakest prototype
    # terms, then whole prototypes, then aggregates (conf kept last).
    # Every drop is counted; a trimmed scope does not advance on ack.
    while len(payload) > max_bytes and body["proto"]:
        report["trimmed"] = True
        dropped["prototypes"] += 1
        weakest = min(body["proto"], key=lambda p: (len(p[1]), p[0]))
        if len(weakest[1]) > 1:
            weakest[1] = weakest[1][:-1]
        else:
            body["proto"].remove(weakest)
        payload = encode(body)
    while len(payload) > max_bytes and body["agg"]:
        report["trimmed"] = True
        dropped["aggregates"] += 1
        body["agg"] = body["agg"][:-1]
        payload = encode(body)
    dropped_conf_tags = []
    while len(payload) > max_bytes and body["conf"]:
        report["trimmed"] = True
        dropped["confidence"] += 1
        dropped_conf_tags.append(body["conf"][-1][0])
        body["conf"] = body["conf"][:-1]
        payload = encode(body)
    if len(payload) > max_bytes:   # cannot happen after trims, fail closed
        return PreparedDelta(b"", report, store.lamport)
    report["dropped"] = {sc: n for sc, n in dropped.items() if n}
    # Advance plan: only scopes fully sent with nothing suppressed.
    advance, held = {}, []
    for sc in scopes:
        if dropped[sc] or suppressed[sc]:
            held.append(sc)
        else:
            advance[sc] = store.lamport
    report["held_back"] = held
    # Confidence baseline moves for computed tags (incl. zero-delta,
    # where nothing needed sending) but NOT for trimmed tags, whose
    # delta must re-send against the old baseline.
    baseline = None
    if new_baseline is not None:
        baseline = {t: v for t, v in new_baseline.items()
                    if t not in dropped_conf_tags}
    report.update({"consent": True, "bytes": len(payload),
                   "agg": len(body["agg"]), "proto": len(body["proto"]),
                   "conf": len(body["conf"])})
    token = _hash([payload.hex(), sorted(advance.items())])
    return PreparedDelta(payload, report, store.lamport,
                         advance=advance, baseline=baseline, token=token)


def commit_export(store, prepared):
    """Peer acked: advance ONLY the scopes prepare_delta marked fully
    sent, never backwards. A forged/stale PreparedDelta (no token, or
    token not matching its payload/advance plan) is refused, so an old
    ack cannot rewind watermarks and resurrect or lose data. Trimmed /
    suppressed scopes stay held back and re-send on the next delta."""
    if not isinstance(prepared, PreparedDelta) or not prepared.payload:
        return False
    expect = _hash([prepared.payload.hex(),
                    sorted(prepared._advance.items())])
    if prepared._token != expect:
        return False
    with store.db:
        for sc, target in prepared._advance.items():
            if sc not in SCOPES or not _is_int(target):
                continue
            current = store.watermarks()[sc]
            if target > current:            # never rewind
                store._set_meta(f"watermark:{sc}", target)
        store._set_meta("watermark", store.watermark)
        if prepared._baseline:
            raw = store._meta("conf_baseline")
            try:
                baseline = json.loads(raw) if raw else {}
            except ValueError:
                baseline = {}
            baseline.update(prepared._baseline)
            store._set_meta("conf_baseline", json.dumps(baseline))
    return True


_DELTA_KEYS = {"v", "kind", "base", "lamport", "day",
               "agg", "proto", "conf", "id"}


def _valid_delta(body, local_lamport=0):
    """Strict inbound shape: exact key set (unknown fields rejected --
    no smuggling channel), bools rejected everywhere, lamport bounded
    near the local clock so a forged 10^18 cannot poison it forever."""
    if not isinstance(body, dict) or set(body) != _DELTA_KEYS:
        return False
    if not _is_int(body["v"]) or body["v"] != SCHEMA_V \
            or body["kind"] != "zero-delta":
        return False
    if not _is_int(body["base"]) or not _is_int(body["lamport"]) \
            or not _is_int(body["day"]):
        return False
    if not 0 <= body["base"] <= body["lamport"] \
            or body["lamport"] > local_lamport + MAX_LAMPORT_JUMP \
            or not 0 <= body["day"] <= 100_000:
        return False
    if not isinstance(body["id"], str) or len(body["id"]) != 32 \
            or any(c not in "0123456789abcdef" for c in body["id"]):
        return False
    agg, proto, conf = body["agg"], body["proto"], body["conf"]
    if not (isinstance(agg, list) and len(agg) <= 64
            and isinstance(proto, list) and len(proto) <= 16
            and isinstance(conf, list) and len(conf) <= 16):
        return False
    seen = set()
    for row in agg:
        if not (isinstance(row, list) and len(row) == 4
                and row[0] in ALLOWED_TAGS and row[1] in ALLOWED_KINDS
                and _is_int(row[2]) and row[2] in BUCKETS
                and _is_int(row[3]) and -100 <= row[3] <= 100):
            return False
        if (row[0], row[1]) in seen:
            return False
        seen.add((row[0], row[1]))
    seen = set()
    for row in proto:
        if not (isinstance(row, list) and len(row) == 3
                and row[0] in ALLOWED_TAGS and isinstance(row[1], list)
                and len(row[1]) <= 32
                and _is_int(row[2]) and row[2] in BUCKETS):
            return False
        if row[0] in seen:
            return False
        seen.add(row[0])
        for term_row in row[1]:
            if not (isinstance(term_row, list) and len(term_row) == 2
                    and isinstance(term_row[0], str)
                    and term_row[0] in VOCAB.get(row[0], ())
                    and _is_int(term_row[1])
                    and 0 <= term_row[1] <= 100):
                return False
    seen = set()
    for row in conf:
        if not (isinstance(row, list) and len(row) == 3
                and row[0] in ALLOWED_TAGS
                and _is_int(row[1]) and -100 <= row[1] <= 100
                and _is_int(row[2]) and row[2] in BUCKETS):
            return False
        if row[0] in seen:
            return False
        seen.add(row[0])
    return True


def apply_delta(store, payload, max_bytes=HARD_MAX_DELTA):
    """Validate + merge an inbound delta. Idempotent, stale-safe,
    deterministic on conflict. Returns a report; NEVER raises on
    malformed input (rejects whole, applies nothing). No auth exists
    yet: only ever feed this payloads from a trusted local source."""
    rep = {"applied": 0, "duplicate": False, "stale": 0,
           "conflicts": 0, "rejected": None}
    try:
        if not isinstance(payload, (bytes, bytearray, memoryview)):
            rep["rejected"] = "invalid-schema"
            return rep
        payload = bytes(payload)
        if not payload:
            rep["rejected"] = "empty"
            return rep
        try:
            cap = min(int(max_bytes), HARD_MAX_DELTA)
        except (TypeError, ValueError, OverflowError):
            cap = HARD_MAX_DELTA
        if len(payload) > cap:
            rep["rejected"] = "oversize"
            return rep
        try:
            body = json.loads(payload.decode("utf-8"))
        except Exception:
            rep["rejected"] = "not-json"
            return rep
        if not _valid_delta(body, store.lamport):
            rep["rejected"] = "invalid-schema"
            return rep
        expect = _hash({kk: body[kk] for kk in
                        ("v", "base", "lamport", "agg", "proto", "conf")})[:32]
        if expect != body["id"]:
            rep["rejected"] = "id-mismatch"
            return rep
        if store.db.execute("SELECT 1 FROM seen_deltas WHERE id=?",
                            (body["id"],)).fetchone():
            rep["duplicate"] = True
            return rep
        version = body["lamport"]
        items = ([(f"agg:{r[0]}:{r[1]}", r) for r in body["agg"]]
                 + [(f"proto:{r[0]}", r[1]) for r in body["proto"]]
                 + [(f"conf:{r[0]}", r[1]) for r in body["conf"]])
        with store.db:
            for key, value in items:
                vhash = _hash(value)
                cur = store.db.execute(
                    "SELECT version,vhash FROM key_state WHERE key=?",
                    (key,)).fetchone()
                if cur and version < cur["version"]:
                    rep["stale"] += 1
                    continue
                if cur and version == cur["version"]:
                    if cur["vhash"] == vhash:
                        continue
                    rep["conflicts"] += 1
                    if vhash < cur["vhash"]:   # deterministic winner
                        continue
                store.db.execute(
                    "INSERT INTO key_state VALUES(?,?,?,?) "
                    "ON CONFLICT(key) DO UPDATE SET version=excluded.version,"
                    "vhash=excluded.vhash,value=excluded.value",
                    (key, version, vhash, json.dumps(value)))
                rep["applied"] += 1
                if key.startswith("proto:"):
                    tag = key[6:]
                    # Reserved namespace: never overwrite a user row,
                    # even in a legacy DB that already has one there.
                    store.db.execute(
                        "INSERT INTO nodes VALUES(?,?,?,?,?,?,?,0) "
                        "ON CONFLICT(id) DO UPDATE SET text=excluded.text,"
                        "version=excluded.version,tombstone=0 "
                        "WHERE nodes.kind='prototype'",
                        (f"proto:{tag}", "prototype", f"prototype {tag}",
                         " ".join(t for t, _w in value),
                         json.dumps([tag]), 0.8, version))
            store.db.execute("INSERT INTO seen_deltas VALUES(?,?)",
                             (body["id"], version))
            # Lamport receive rule: local clock never goes backwards
            # (and validation already bounded how far it can jump).
            if version > store.lamport:
                store._set_meta("lamport", version)
        return rep
    except Exception:
        return {"applied": 0, "duplicate": False, "stale": 0,
                "conflicts": 0, "rejected": "invalid-schema"}


def status():
    return {"ok": True, "model": "Zero", "component": "zero-sync",
            "schema_v": SCHEMA_V, "storage": "sqlite3 (stdlib)",
            "consent_default": "off (fail-closed)",
            "leaves_device": "bucketed aggregates + allowlist-vocab "
                             "prototypes + quantised confidence deltas, "
                             "consent + k>=3 suppression permitting; "
                             "ALSO exact lamport/base mutation counters "
                             "and a coarse day bucket (known leakage, "
                             "design decision still open)",
            "never_leaves": "node ids, labels, text, device/user ids, "
                            "precise timestamps",
            "max_delta_bytes_default": DEFAULT_MAX_DELTA}


if __name__ == "__main__":
    print(json.dumps(status(), indent=1))

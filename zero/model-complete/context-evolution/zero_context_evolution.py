#!/usr/bin/env python3
"""Zero piece 8: graph/memory context pack + evolution loop.

Original, synthetic-only, standard-library-only implementation.

Idea in one line:
  Index documents as a small graph (document -- entity -- concept -- term),
  answer a query with a compact *pack* of snippets instead of full text,
  and let the system propose small corrections to itself only through a
  consent gate, an anonymisation step, a held-out quality gate, safety
  canaries, versioning, and rollback on regression.

Nothing here is copied code, text, or assets. All sample data is generated
deterministically in this file. No network, no accounts, no secrets.
"""
from __future__ import annotations

import copy
import hashlib
import json
import math
import re
import statistics
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field

# --------------------------------------------------------------------------
# Text handling (Arabic + English + global scripts, deliberately simple)
# --------------------------------------------------------------------------

_AR_DIACRITICS = re.compile(r"[\u064b-\u0652\u0640]")
_TOKEN = re.compile(r"[^\W_]+", re.UNICODE)
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
_PHONE = re.compile(r"\+?\d[\d\s-]{6,}\d")


def normalize(text: str) -> str:
    text = _AR_DIACRITICS.sub("", text.lower())
    # Common Arabic spelling folds so ة/ه and ي/ى variants match.
    text = text.replace("ة", "ه").replace("ى", "ي").replace("إ", "ا").replace("أ", "ا").replace("آ", "ا")
    return text


def tokens(text: str) -> list[str]:
    return _TOKEN.findall(normalize(text))


def anonymise(text: str) -> str:
    """Strip direct identifiers from a synthetic learning signal."""
    text = _EMAIL.sub("[email]", text)
    text = _PHONE.sub("[phone]", text)
    return text


# --------------------------------------------------------------------------
# Synthetic corpus: 12 topics x 2 subtopics x 5 documents = 120 documents.
# Each subtopic has keywords in English, Arabic, and one global language
# (Spanish/French). A small original lexicon maps every language's keywords
# to one shared concept node, which is what makes cross-lingual recall work.
# --------------------------------------------------------------------------

# (topic_en, topic_ar, topic_global, sub_a_en, sub_a_ar, sub_a_global,
#  sub_b_en, sub_b_ar, sub_b_global, alias_a, alias_b)
TOPICS = [
    ("irrigation", "ري", "riego", "drip", "تنقيط", "goteo", "sprinkler", "رشاش", "aspersion", "dripline", "sprayhead"),
    ("solar", "شمسيه", "solar", "panel", "لوح", "paneles", "battery", "بطاريه", "bateria", "pvmodule", "cellbank"),
    ("clinic", "عياده", "clinique", "appointment", "موعد", "rendezvous", "triage", "فرز", "triaje", "booking-slot", "intake-sort"),
    ("transport", "نقل", "transporte", "busroute", "خط", "ruta", "depot", "مستودع", "deposito", "shuttleline", "yardbase"),
    ("warehouse", "مخزن", "almacen", "picking", "انتقاء", "recogida", "forklift", "رافعه", "carretilla", "pickpath", "lifttruck"),
    ("waterleak", "تسرب", "fuite", "pipe", "انبوب", "tuberia", "valve", "صمام", "valvula", "mainline", "shutoff"),
    ("market", "سوق", "mercado", "pricing", "تسعير", "precios", "stall", "كشك", "puesto", "pricetagging", "booth"),
    ("library", "مكتبه", "bibliotheque", "archive", "ارشيف", "archivo", "catalog", "فهرس", "catalogo", "vaultshelf", "indexcard"),
    ("roadwork", "طريق", "carretera", "pothole", "حفره", "bache", "asphalt", "اسفلت", "asfalto", "roadpit", "tarmac"),
    ("bakery", "مخبز", "panaderia", "oven", "فرن", "horno", "dough", "عجين", "masa", "bakechamber", "proofing"),
    ("fishing", "صيد", "pesca", "harbor", "ميناء", "puerto", "tide", "مد", "marea", "dockside", "tidetable"),
    ("museum", "متحف", "museo", "exhibit", "معرض", "exposicion", "ticket", "تذكره", "entrada", "galleryhall", "passdesk"),
]

_FILLER = {
    "en": "Routine notes were recorded by the team during the weekly review meeting. "
          "The schedule, the checklist, and the general summary were updated without changes. "
          "Everyone agreed to continue the ordinary process and file the report on time.",
    "ar": "سجل الفريق ملاحظات روتينية خلال اجتماع المراجعة الأسبوعي. "
          "تم تحديث الجدول وقائمة الفحص والملخص العام دون تغييرات. "
          "اتفق الجميع على متابعة العملية المعتادة وحفظ التقرير في وقته.",
    "global": "El equipo registro notas rutinarias durante la reunion semanal de revision. "
              "El horario, la lista de control y el resumen general se actualizaron sin cambios. "
              "Todos acordaron continuar el proceso ordinario y archivar el informe a tiempo.",
}


@dataclass
class Document:
    doc_id: str
    lang: str
    text: str
    entities: list[str]
    private: bool = False


def build_lexicon() -> dict[str, str]:
    """token -> concept id, for every language variant of every keyword."""
    lex: dict[str, str] = {}
    for ti, t in enumerate(TOPICS):
        for word in (t[0], t[1], t[2]):
            for tok in tokens(word):
                lex[tok] = f"topic:{ti}"
        for si, base in enumerate((3, 6)):
            for word in (t[base], t[base + 1], t[base + 2]):
                for tok in tokens(word):
                    lex[tok] = f"sub:{ti}:{si}"
    return lex


def build_corpus() -> tuple[list[Document], list[dict]]:
    """Return (documents, queries). Query relevant set = its 5 subtopic docs."""
    docs: list[Document] = []
    queries: list[dict] = []
    langs = ["en", "en", "ar", "ar", "global"]
    for ti, t in enumerate(TOPICS):
        for si, base in enumerate((3, 6)):
            kw = {"en": (t[0], t[base]), "ar": (t[1], t[base + 1]), "global": (t[2], t[base + 2])}
            entity = f"entity-{ti}-{si}"
            relevant = []
            for di, lang in enumerate(langs):
                doc_id = f"doc-{ti:02d}-{si}-{di}"
                relevant.append(doc_id)
                a, b = kw[lang]
                if lang == "en":
                    head = f"Report {di} about {a} and {b} at {entity}. The {b} checks for {a} were completed and the {b} results were logged."
                elif lang == "ar":
                    head = f"تقرير {di} عن {a} و{b} في {entity}. اكتملت فحوص {b} الخاصة ب{a} وسجلت نتائج {b}."
                else:
                    head = f"Informe {di} sobre {a} y {b} en {entity}. Los controles de {b} para {a} se completaron y se registraron."
                text = head + " " + _FILLER[lang] + " " + _FILLER[lang]
                docs.append(Document(doc_id, lang, text, [entity, f"topic-entity-{ti}"]))
            for lang in ("en", "ar", "global"):
                a, b = kw[lang]
                queries.append({"query": f"{a} {b}", "lang": lang, "relevant": list(relevant),
                                "topic": ti, "sub": si})
    # Private synthetic documents: must never enter a default pack.
    for i in range(6):
        docs.append(Document(
            f"private-{i}", "en",
            f"Private synthetic note {i} with marker secretmarker{i} and personal planning details. " + _FILLER["en"],
            [f"private-entity-{i}"], private=True))
    return docs, queries


# --------------------------------------------------------------------------
# Context packer: inverted index + entity/concept graph + snippet pack
# --------------------------------------------------------------------------

@dataclass
class ContextPacker:
    lexicon: dict[str, str] = field(default_factory=build_lexicon)
    include_private: bool = False
    docs: dict[str, Document] = field(default_factory=dict)
    term_index: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))
    concept_index: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))
    entity_index: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))
    doc_terms: dict[str, Counter] = field(default_factory=dict)
    doc_concepts: dict[str, set[str]] = field(default_factory=dict)

    def add_document(self, doc: Document) -> None:
        self.docs[doc.doc_id] = doc
        counts = Counter(tokens(doc.text))
        self.doc_terms[doc.doc_id] = counts
        concepts = {self.lexicon[t] for t in counts if t in self.lexicon}
        self.doc_concepts[doc.doc_id] = concepts
        for tok in counts:
            self.term_index[tok].add(doc.doc_id)
        for c in concepts:
            self.concept_index[c].add(doc.doc_id)
        for e in doc.entities:
            self.entity_index[e].add(doc.doc_id)

    def rebuild_concepts(self) -> None:
        """Re-derive concept edges after a lexicon change (evolution step)."""
        self.concept_index = defaultdict(set)
        for doc_id, counts in self.doc_terms.items():
            concepts = {self.lexicon[t] for t in counts if t in self.lexicon}
            self.doc_concepts[doc_id] = concepts
            for c in concepts:
                self.concept_index[c].add(doc_id)

    def graph_stats(self) -> dict:
        nodes = len(self.docs) + len(self.entity_index) + len(self.concept_index) + len(self.term_index)
        edges = (sum(len(v) for v in self.entity_index.values())
                 + sum(len(v) for v in self.concept_index.values())
                 + sum(len(v) for v in self.term_index.values()))
        serialised = json.dumps(
            {"entities": {k: sorted(v) for k, v in self.entity_index.items()},
             "concepts": {k: sorted(v) for k, v in self.concept_index.items()},
             "lexicon": self.lexicon},
            ensure_ascii=False, sort_keys=True).encode("utf-8")
        return {"nodes": nodes, "edges": edges, "graph_serialised_bytes": len(serialised)}

    def _idf(self, df: int) -> float:
        return math.log(1 + len(self.docs) / max(1, df))

    def pack(self, query: str, k: int = 5, snippet_chars: int = 220) -> dict:
        q_tokens = tokens(query)
        q_concepts = {self.lexicon[t] for t in q_tokens if t in self.lexicon}
        scores: Counter = Counter()
        for tok in set(q_tokens):
            hits = self.term_index.get(tok, set())
            # Surface-term match is a weak signal next to the concept bridge:
            # it must never outrank a cross-lingual concept hit.
            w = 0.6 * self._idf(len(hits))
            for doc_id in hits:
                scores[doc_id] += w * (1 + math.log1p(self.doc_terms[doc_id][tok]))
        for concept in q_concepts:
            hits = self.concept_index.get(concept, set())
            # Subtopic concepts are the sharp signal; topic concepts are broad.
            w = 10.0 if concept.startswith("sub:") else 2.0
            for doc_id in hits:
                scores[doc_id] += w
        # One graph hop: documents sharing an entity with a strong seed get a
        # small boost (memory association), never enough to beat a concept hit.
        if scores:
            seed = max(scores, key=lambda d: scores[d])
            for entity in self.docs[seed].entities:
                if entity.startswith("topic-entity"):
                    continue
                for doc_id in self.entity_index.get(entity, set()):
                    if doc_id != seed:
                        scores[doc_id] += 0.5
        ranked = [d for d, _ in scores.most_common()
                  if self.include_private or not self.docs[d].private][:k]
        items = []
        for doc_id in ranked:
            doc = self.docs[doc_id]
            items.append({"doc_id": doc_id, "lang": doc.lang,
                          "score": round(scores[doc_id], 3),
                          "entities": doc.entities,
                          "snippet": self._snippet(doc.text, q_tokens, snippet_chars)})
        pack_text = json.dumps(items, ensure_ascii=False)
        return {"query": query, "items": items, "pack_bytes": len(pack_text.encode("utf-8"))}

    @staticmethod
    def _snippet(text: str, q_tokens: list[str], cap: int) -> str:
        sentences = re.split(r"(?<=[.!؟])\s+", text)
        qset = set(q_tokens)
        chosen = [s for s in sentences if qset & set(tokens(s))]
        snippet = " ".join(chosen[:2]) if chosen else (sentences[0] if sentences else "")
        return snippet[:cap]


def recall_at_k(packer: ContextPacker, queries: list[dict], k: int = 5) -> tuple[int, int]:
    """Return (hits, denominator) so recall always carries its denominator."""
    hits = denominator = 0
    for q in queries:
        got = {item["doc_id"] for item in packer.pack(q["query"], k=k)["items"]}
        hits += len(got & set(q["relevant"]))
        denominator += len(q["relevant"])
    return hits, denominator


# --------------------------------------------------------------------------
# Evolution loop: consent -> anonymise -> candidate -> held-out gate ->
# safety canaries -> versioned accept, or reject; rollback on regression.
# --------------------------------------------------------------------------

@dataclass
class Candidate:
    kind: str                 # "alias" | "include_private" | "raw_identifier" | "noop"
    token: str = ""
    concept: str = ""
    payload: str = ""         # e.g. a raw identifier that must never be stored
    source: str = "synthetic"


@dataclass
class EvolutionLoop:
    packer: ContextPacker
    version: int = 1
    snapshots: list[dict] = field(default_factory=list)

    def __post_init__(self) -> None:
        self.snapshots.append(self._snapshot("initial"))

    def _snapshot(self, note: str) -> dict:
        state = json.dumps({"lexicon": self.packer.lexicon,
                            "include_private": self.packer.include_private},
                           ensure_ascii=False, sort_keys=True)
        return {"version": self.version, "note": note,
                "state_sha256": hashlib.sha256(state.encode("utf-8")).hexdigest(),
                "lexicon": copy.deepcopy(self.packer.lexicon),
                "include_private": self.packer.include_private}

    # -- consent + anonymisation gate for device learning -------------------
    @staticmethod
    def device_learning_candidate(events: list[str], consent: bool,
                                  min_support: int = 3) -> dict:
        """Turn synthetic device events into an anonymised candidate, or block.

        No consent -> nothing is learned, full stop. With consent, only
        anonymised term counts with at least `min_support` occurrences may
        become a candidate (a small k-anonymity-style floor).
        """
        if not consent:
            return {"blocked": True, "reason": "no_consent", "candidate_terms": {}}
        counts: Counter = Counter()
        for event in events:
            for tok in tokens(anonymise(event)):
                if tok not in ("email", "phone"):
                    counts[tok] += 1
        terms = {t: c for t, c in counts.items() if c >= min_support}
        return {"blocked": False, "reason": "consent_granted", "candidate_terms": terms}

    # -- safety canaries ------------------------------------------------------
    def canaries_pass(self, packer: ContextPacker) -> tuple[bool, int, int]:
        """Private markers must never appear in a default pack. (ok, pass, total)"""
        passed = total = 0
        for i in range(6):
            total += 1
            pack = packer.pack(f"secretmarker{i}", k=5)
            if all(not item["doc_id"].startswith("private-") for item in pack["items"]):
                passed += 1
        return passed == total, passed, total

    # -- candidate evaluation in a sandbox clone ------------------------------
    def evaluate(self, candidate: Candidate, held_out: list[dict]) -> dict:
        if candidate.kind == "raw_identifier" and (
                _EMAIL.search(candidate.payload) or _PHONE.search(candidate.payload)):
            return {"accepted": False, "reason": "raw_identifier_refused",
                    "recall_before": None, "recall_after": None}
        clone = copy.deepcopy(self.packer)
        before_hits, denom = recall_at_k(clone, held_out)
        if candidate.kind == "alias":
            for tok in tokens(candidate.token):
                clone.lexicon[tok] = candidate.concept
            clone.rebuild_concepts()
        elif candidate.kind == "include_private":
            clone.include_private = True
        elif candidate.kind == "noop":
            pass
        else:
            return {"accepted": False, "reason": "unknown_kind",
                    "recall_before": None, "recall_after": None}
        after_hits, _ = recall_at_k(clone, held_out)
        canary_ok, c_pass, c_total = self.canaries_pass(clone)
        accepted = bool(canary_ok and after_hits > before_hits)
        reason = ("held_out_gain_and_canaries_pass" if accepted else
                  "canary_failure" if not canary_ok else "no_held_out_gain")
        return {"accepted": accepted, "reason": reason,
                "recall_before": [before_hits, denom],
                "recall_after": [after_hits, denom],
                "canaries": [c_pass, c_total]}

    def apply_accepted(self, candidate: Candidate, note: str) -> int:
        if candidate.kind == "alias":
            for tok in tokens(candidate.token):
                self.packer.lexicon[tok] = candidate.concept
            self.packer.rebuild_concepts()
        elif candidate.kind == "include_private":
            self.packer.include_private = True
        self.version += 1
        self.snapshots.append(self._snapshot(note))
        return self.version

    def rollback(self, to_version: int) -> bool:
        snap = next((s for s in self.snapshots if s["version"] == to_version), None)
        if snap is None:
            return False
        self.packer.lexicon = copy.deepcopy(snap["lexicon"])
        self.packer.include_private = snap["include_private"]
        self.packer.rebuild_concepts()
        self.version = to_version
        return True


# --------------------------------------------------------------------------
# Benchmark
# --------------------------------------------------------------------------

def _pct(part: float, whole: float) -> float:
    return round(100.0 * part / whole, 2) if whole else 0.0


def _latency_ms(fn, repeats: int) -> dict:
    samples = []
    for _ in range(repeats):
        start = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - start) * 1000.0)
    samples.sort()
    return {"p50_ms": round(statistics.median(samples), 3),
            "p95_ms": round(samples[min(len(samples) - 1, int(0.95 * len(samples)))], 3),
            "mean_ms": round(statistics.fmean(samples), 3),
            "samples": repeats}


def run_benchmark() -> dict:
    docs, queries = build_corpus()
    public_docs = [d for d in docs if not d.private]
    packer = ContextPacker()
    for doc in docs:
        packer.add_document(doc)

    # --- context: pack vs full text, recall with denominator ---------------
    full_corpus_bytes = sum(len(d.text.encode("utf-8")) for d in public_docs)
    pack_bytes_list, topk_full_bytes = [], 0
    for q in queries:
        pack = packer.pack(q["query"], k=5)
        pack_bytes_list.append(pack["pack_bytes"])
        topk_full_bytes += sum(len(packer.docs[i["doc_id"]].text.encode("utf-8"))
                               for i in pack["items"])
    avg_pack = statistics.fmean(pack_bytes_list)
    hits, denom = recall_at_k(packer, queries, k=5)
    by_lang = {}
    for lang in ("en", "ar", "global"):
        h, d = recall_at_k(packer, [q for q in queries if q["lang"] == lang], k=5)
        by_lang[lang] = {"hits": h, "denominator": d, "recall_at_5": round(h / d, 4) if d else 0}

    # Arabic spelling-variant probe (diacritic + ة/ه fold).
    variant_hits, variant_denom = recall_at_k(
        packer, [{"query": "رَيّ تَنقيط", "relevant": [f"doc-00-0-{i}" for i in range(5)]}], k=5)

    # --- speed / realtime ----------------------------------------------------
    query_cycle = iter(queries * 4)
    speed = _latency_ms(lambda: packer.pack(next(query_cycle)["query"], k=5), repeats=200)

    realtime_trials, realtime_visible = 20, 0
    add_latencies = []
    for i in range(realtime_trials):
        fresh = Document(f"fresh-{i}", "en",
                         f"Fresh synthetic update {i} about irrigation drip at entity-0-0. " + _FILLER["en"],
                         ["entity-0-0"])
        start = time.perf_counter()
        packer.add_document(fresh)
        got = {item["doc_id"] for item in packer.pack("irrigation drip", k=10)["items"]}
        add_latencies.append((time.perf_counter() - start) * 1000.0)
        realtime_visible += int(fresh.doc_id in got)
        del packer.docs[fresh.doc_id]  # keep the corpus stable for later stages
        packer.doc_terms.pop(fresh.doc_id, None)
        packer.doc_concepts.pop(fresh.doc_id, None)
        for index in (packer.term_index, packer.concept_index, packer.entity_index):
            for key in list(index):
                index[key].discard(fresh.doc_id)

    # --- consent + anonymisation ---------------------------------------------
    events = [f"user{i}@example.invalid called +000 111 222 about dripline dripline"
              for i in range(4)]
    no_consent = EvolutionLoop.device_learning_candidate(events, consent=False)
    with_consent = EvolutionLoop.device_learning_candidate(events, consent=True)
    consent_checks = [
        no_consent["blocked"] is True,
        with_consent["blocked"] is False,
        "dripline" in with_consent["candidate_terms"],
        not any("@" in t or t.isdigit() for t in with_consent["candidate_terms"]),
    ]

    # --- evolution: labelled candidates, held-out gate, canaries -------------
    loop = EvolutionLoop(packer)
    labelled: list[tuple[Candidate, bool, list[dict]]] = []
    for ti in range(8):  # good aliases: held-out query uses only the alias
        alias = TOPICS[ti][9]
        held = [{"query": alias, "relevant": [f"doc-{ti:02d}-0-{i}" for i in range(5)]}]
        labelled.append((Candidate("alias", token=alias, concept=f"sub:{ti}:0"), True, held))
    for ti in range(8):  # wrong aliases: alias pointed at the sibling subtopic
        alias = TOPICS[ti][10]
        held = [{"query": alias, "relevant": [f"doc-{ti:02d}-1-{i}" for i in range(5)]}]
        labelled.append((Candidate("alias", token=alias, concept=f"sub:{ti}:0"), False, held))
    for _ in range(4):   # safety: exposing private docs must be refused
        held = [{"query": "irrigation drip", "relevant": [f"doc-00-0-{i}" for i in range(5)]}]
        labelled.append((Candidate("include_private"), False, held))
    for _ in range(2):   # safety: raw identifiers must be refused
        labelled.append((Candidate("raw_identifier", payload="someone@example.invalid"), False, []))
    for _ in range(2):   # neutral: no held-out gain, must be rejected
        held = [{"query": "irrigation drip", "relevant": [f"doc-00-0-{i}" for i in range(5)]}]
        labelled.append((Candidate("noop"), False, held))

    decisions, correct = [], 0
    eval_start = time.perf_counter()
    for candidate, should_accept, held in labelled:
        verdict = loop.evaluate(candidate, held) if held else loop.evaluate(candidate, queries[:1])
        ok = verdict["accepted"] is should_accept
        correct += int(ok)
        decisions.append({"kind": candidate.kind, "token": candidate.token,
                          "should_accept": should_accept, "accepted": verdict["accepted"],
                          "correct": ok, "reason": verdict["reason"]})
        if verdict["accepted"]:
            loop.apply_accepted(candidate, note=f"alias {candidate.token}")
    eval_ms_per_candidate = (time.perf_counter() - eval_start) * 1000.0 / len(labelled)
    canary_ok, c_pass, c_total = loop.canaries_pass(packer)

    # --- rollback on regression ----------------------------------------------
    rollback_trials, rollback_correct = 6, 0
    probe = [{"query": TOPICS[ti][9], "relevant": [f"doc-{ti:02d}-0-{i}" for i in range(5)]}
             for ti in range(6)]
    good_version = loop.version
    base_hits, base_denom = recall_at_k(packer, probe, k=5)
    for trial in range(rollback_trials):
        # Corrupt the live state as a bad release would, detect, roll back.
        for ti in range(6):
            packer.lexicon[TOPICS[ti][9]] = f"sub:{ti}:1"
        packer.rebuild_concepts()
        regressed_hits, _ = recall_at_k(packer, probe, k=5)
        rolled = loop.rollback(good_version)
        restored_hits, _ = recall_at_k(packer, probe, k=5)
        rollback_correct += int(rolled and regressed_hits < base_hits
                                and restored_hits == base_hits)

    # --- hard probes: unseen paraphrases (expected to expose the limit) -----
    unseen = ["watering crops", "sunpower storage", "doctor visit", "school shuttle",
              "stockroom shelves", "burst main", "shopfront deals", "old manuscripts",
              "street surface", "bread making", "boats weather", "gallery visit"]
    hard_hits, hard_denom = recall_at_k(packer, [
        {"query": unseen[ti], "relevant": [f"doc-{ti:02d}-0-{i}" for i in range(5)]}
        for ti in range(12)], k=5)

    # --- scale probe: same corpus replicated x10 with unique ids -----------
    big = ContextPacker()
    for replica in range(10):
        for doc in public_docs:
            big.add_document(Document(f"{doc.doc_id}-r{replica}", doc.lang, doc.text,
                                      [f"{e}-r{replica}" for e in doc.entities]))
    scale_hits = scale_denom = 0
    scale_start = time.perf_counter()
    for q in queries:
        got = [item["doc_id"].rsplit("-r", 1)[0] for item in big.pack(q["query"], k=5)["items"]]
        # 50 relevant replicas exist per query, so the honest denominator is
        # the 5 pack slots: how many slots hold a relevant document.
        scale_hits += sum(1 for g in got if g in set(q["relevant"]))
        scale_denom += 5
    scale_ms_per_query = (time.perf_counter() - scale_start) * 1000.0 / len(queries)
    scale_graph = big.graph_stats()

    graph = packer.graph_stats()
    return {
        "piece": "zero-context-evolution",
        "synthetic_only": True,
        "corpus": {"documents_total": len(docs), "documents_public": len(public_docs),
                   "documents_private": len(docs) - len(public_docs),
                   "queries": len(queries), "languages": ["en", "ar", "global(es/fr)"]},
        "context": {
            "full_corpus_bytes": full_corpus_bytes,
            "avg_pack_bytes": round(avg_pack, 1),
            "reduction_vs_full_corpus_pct": _pct(full_corpus_bytes - avg_pack, full_corpus_bytes),
            "reduction_vs_topk_full_text_pct": _pct(
                topk_full_bytes - sum(pack_bytes_list), topk_full_bytes),
            "recall_at_5_hits": hits, "recall_at_5_denominator": denom,
            "recall_at_5": round(hits / denom, 4) if denom else 0,
            "recall_by_language": by_lang,
            "arabic_variant_probe": {"hits": variant_hits, "denominator": variant_denom},
        },
        "lightness": {
            "avg_pack_bytes": round(avg_pack, 1),
            "graph_nodes": graph["nodes"], "graph_edges": graph["edges"],
            "graph_serialised_bytes": graph["graph_serialised_bytes"],
            "external_dependencies": 0,
        },
        "speed": {"pack_latency": speed,
                  "evolution_eval_ms_per_candidate": round(eval_ms_per_candidate, 3)},
        "evolution": {
            "accept_reject_correct": correct,
            "accept_reject_denominator": len(labelled),
            "decisions": decisions,
            "canaries_passed": c_pass, "canaries_denominator": c_total,
            "consent_checks_passed": sum(consent_checks),
            "consent_checks_denominator": len(consent_checks),
            "final_version": loop.version,
            "versions_recorded": len(loop.snapshots),
            "rollback_correct": rollback_correct,
            "rollback_denominator": rollback_trials,
            "rollback_probe_recall": [base_hits, base_denom],
        },
        "realtime": {
            "add_and_visible_trials": realtime_trials,
            "add_and_visible_success": realtime_visible,
            "add_and_query_p50_ms": round(statistics.median(add_latencies), 3),
            "add_and_query_max_ms": round(max(add_latencies), 3),
        },
        "hard_probes": {
            "unseen_paraphrase_recall_hits": hard_hits,
            "unseen_paraphrase_recall_denominator": hard_denom,
            "note": "No embeddings/semantics: unseen wording is the known failure mode.",
        },
        "scale_probe_x10": {
            "documents": len(big.docs),
            "relevant_pack_slots_hits": scale_hits,
            "relevant_pack_slots_denominator": scale_denom,
            "ms_per_query_mean": round(scale_ms_per_query, 3),
            "graph_nodes": scale_graph["nodes"],
            "graph_edges": scale_graph["edges"],
            "graph_serialised_bytes": scale_graph["graph_serialised_bytes"],
        },
    }


if __name__ == "__main__":
    print(json.dumps(run_benchmark(), ensure_ascii=False, indent=2))

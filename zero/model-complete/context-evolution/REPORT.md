# Zero piece 8 — graph/memory context pack + evolution loop

Original, synthetic-only, standard-library-only. No copied code, assets, or
text. No network, accounts, secrets, money, or push. Measured 2026-12-29 on
this VM by running `python3 zero_context_evolution.py > results.json`
(latency figures vary slightly per run; `results.json` is the recorded run).

## Five priority numbers first

1. **Context — 98.78% smaller than full corpus, recall@5 360/360.**
   Average pack 986.8 bytes vs 80,804 bytes of public full text
   (120 documents, 72 queries: English/Arabic/global). Against the fairer
   baseline — full text of just the top-5 documents — reduction is 70.69%.
   Recall@5 by language: en 120/120, ar 120/120, global (es/fr) 120/120.
   Arabic diacritic/spelling-variant probe: 5/5.
2. **Lightness — 986.8-byte average pack, 0 external dependencies.**
   Graph: 490 nodes, 5,742 edges; serialised entity+concept+lexicon graph
   10,691 bytes (excludes document text and the term index — see limits).
   At ×10 scale (1,200 docs): 91,900-byte serialised graph, relevant pack
   slots 360/360.
3. **Speed — pack latency p50 0.279 ms, p95 0.498 ms** (200 samples,
   126-document corpus). ×10 scale: 0.536 ms/query mean. Evolution
   candidate evaluation: ~29.2 ms/candidate (deep-copy sandbox — the
   slowest part, see limits).
4. **Evolution — accept/reject 24/24 correct, rollback 6/6.**
   8 good aliases accepted, 8 wrong aliases rejected (no held-out gain),
   4 private-exposure candidates rejected (canary failure), 2 raw-identifier
   candidates refused, 2 neutral candidates rejected. Safety canaries 6/6,
   consent/anonymisation checks 4/4, versions recorded 9 (v1 → v9, each with
   a state sha256). Rollback probe recall restored to 30/30 in all 6
   corruption trials.
5. **Realtime — new document visible in the very next query 20/20,**
   add-and-query p50 0.55 ms, max 0.696 ms. No rebuild, no restart:
   incremental index update only.

## What was built

- **Context pack** (`ContextPacker`): documents indexed into a graph of
  document–entity, document–concept, and document–term edges. A small
  original lexicon maps English, Arabic, and Spanish/French keywords to
  shared concept nodes, so a query in one language retrieves documents in
  the others. Scoring: concept hits dominate, surface-term (IDF) match is
  deliberately weak, one entity-graph hop adds a small association boost.
  Output is a compact pack: doc id, language, score, entities, and a
  ≤220-char snippet per document — not full text. Private documents are
  excluded by default.
- **Consent gate** (`device_learning_candidate`): no consent → nothing is
  learned, blocked outright. With consent, events are anonymised (email /
  phone patterns stripped) and only term counts with support ≥ 3 may become
  an improvement candidate (a k-anonymity-style floor).
- **Evolution loop** (`EvolutionLoop`): each correction candidate is tried
  in a sandbox clone, must improve held-out recall *and* pass safety
  canaries (private markers must never enter a default pack), and is
  refused outright if it carries a raw identifier. Accepted candidates
  bump the version and store a hashed snapshot; `rollback(version)`
  restores lexicon + privacy flag and rebuilds concept edges.

## Critique vs the legendary bar — not there yet

- **Recall 360/360 is by construction.** The lexicon covers the query
  vocabulary, documents are uniform and unambiguous. The honest counter-
  number: unseen paraphrases score **0/60** — there is no semantics,
  embedding, or real language understanding here. A legendary Zero needs
  that layer; this piece is the graph/pack/evolution skeleton it would
  plug into, plus the alias-learning path that closes vocabulary gaps one
  gated correction at a time.
- **98.78% flatters.** Reduction vs the whole corpus grows trivially with
  corpus size; the fair comparator is 70.69% vs top-5 full text, and even
  that uses short synthetic documents (~673 bytes each). Long real
  documents, overlapping content, and snippet quality are untested.
- **Arabic is folds, not morphology.** Diacritic removal and ة/ه, ي/ى,
  إ/أ/آ folding only — no stemming, dialects, or clitic handling. "Global"
  is Spanish/French keywords, not global language coverage.
- **Evolution is alias rules only.** Held-out sets are one query per
  candidate; canaries test only private-marker leakage; anonymisation is
  regex + support floor, not a privacy proof; consent is a boolean, not a
  real consent record/audit trail. Rollback restores a lexicon snapshot —
  there are no learned weights or user data to roll back yet.
- **Scale/latency evidence is thin.** 126 documents (1,200 replicated) on
  one VM, no concurrency, persistence, or memory ceiling measured; the
  serialised-graph figure excludes term index and document store.
  Candidate evaluation deep-copies the packer (~29 ms here) and will not
  scale as-is — it needs copy-on-write state.
- No security review, no real user data, no integration test inside Mute.

What *is* proven, with denominators: the pack is ~71% smaller than the
full text it replaces at equal retrieved set on this corpus; cross-lingual
retrieval works through the concept graph; the evolution gate accepts
exactly the good corrections and rejects wrong/unsafe/neutral ones
(24/24); rollback restores prior behaviour (6/6); updates are visible
immediately (20/20) at sub-millisecond pack latency.

## Plug-in sketch for Zero

```python
from zero_context_evolution import ContextPacker, EvolutionLoop, Candidate, Document

packer = ContextPacker()
packer.add_document(Document(doc_id, lang, text, entities, private=False))
pack = packer.pack(user_query, k=5)          # -> compact context for the model

loop = EvolutionLoop(packer)
signal = loop.device_learning_candidate(events, consent=user_consented)
if not signal["blocked"]:
    verdict = loop.evaluate(Candidate("alias", token=t, concept=c), held_out)
    if verdict["accepted"]:
        loop.apply_accepted(candidate, note="...")   # versioned snapshot
# on monitored regression: loop.rollback(previous_version)
```

Zero would own: real document/memory ingestion, the semantic layer that
fixes the 0/60 paraphrase failure, real consent records, and persistence.
This piece owns: pack format, graph indexing, and the gated
propose → held-out → canary → version → rollback loop.

## Files

- `zero_context_evolution.py` — implementation + synthetic corpus + benchmark
- `results.json` — recorded measurement run (all numbers above)
- `REPORT.md` — this file

#!/usr/bin/env python3
"""Synthetic eval for context_lifetime. Deterministic, no real data.
Writes results.json + SUMMARY.md next to this file."""
import hashlib
import json
import os
import sys
from datetime import datetime, timezone, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from context_lifetime import ContextStore, tokenize, legacy_tokenize

HERE = os.path.dirname(os.path.abspath(__file__))
CAIRO = timezone(timedelta(hours=2))  # EET, no DST

NOUNS = """قهوه شاي عصير خبز جبن تمر عسل زيتون أرز لحم سمك دجاج بيض حليب سكر ملح فلفل نعناع ليمون برتقال
تفاح موز عنب بطيخ خوخ مشمش تين رمان كمثرى أناناس مانجو فراوله كرز توت لوز جوز بندق فستق كاجو سمسم
كتاب قلم دفتر حقيبه ساعه نظاره مفتاح هاتف حاسوب سياره دراجه طائره سفينه قطار جسر برج حديقه مكتبه مدرسه مستشفى
سوق مسجد كنيسه متحف مسرح ملعب شاطئ جبل نهر بحيره صحراء غابه وادي جزيره قريه مدينه ميناء مطار محطه طريق""".split()
# 80 anchors (asserted below); templates cycle so context words vary a little
TEMPLATES = [
    "المستخدم يفضل {n} في المنزل صباحا",
    "المستخدم يفضل {n} مع العمل مساء",
    "المستخدم يطلب {n} بسرعه عاجل",
    "المستخدم يحب {n} في البيت دائما",
]
# True out-of-lexicon synonyms (NOT in the bridge): noun -> paraphrase word
OOL = {"قهوه": "بن", "سياره": "مركبه", "هاتف": "محمول", "كتاب": "مجلد",
       "منزل": "مسكن", "حديقه": "بستان", "مدرسه": "معهد", "طائره": "طياره",
       "سفينه": "باخره", "دراجه": "عجله", "ساعه": "ميقات", "حقيبه": "شنطه",
       "نظاره": "عوينات", "جسر": "قنطره", "نهر": "مجرى", "جبل": "قمه",
       "شاطئ": "ساحل", "سوق": "بازار", "قلم": "يراع", "مفتاح": "مزلاج"}


def recall_at_5(store, queries):
    """queries: list of (query, target_id). Returns (hits, n)."""
    hits = sum(1 for q, tid in queries
               if any(h["id"] == tid for h in store.search(q, k=5)))
    return hits, len(queries)


def main():
    started = datetime.now(CAIRO)
    assert len(NOUNS) == 80, len(NOUNS)
    assert len({tokenize(n)[0] for n in NOUNS}) == 80, "anchor collision after folds/stem"

    # --- regression: legacy tokenizer on Arabic ---
    legacy_zero = sum(1 for n in NOUNS if not legacy_tokenize(f"المستخدم يفضل {n}"))
    new_zero = sum(1 for n in NOUNS if not tokenize(f"المستخدم يفضل {n}"))

    # --- main store: 80 persistent (consented) docs ---
    store = ContextStore()
    ids = [store.add_persistent(TEMPLATES[i % 4].format(n=n), consent=True)
           for i, n in enumerate(NOUNS)]
    assert all(ids)

    exact = [(f"يفضل {n}", ids[i]) for i, n in enumerate(NOUNS)]
    in_lex = [(f"يعشق {n}", ids[i]) for i, n in enumerate(NOUNS)]  # يعشق->يفضل bridge, anchor kept
    fold = [(f"يُفَضِّل {n.replace('ه', 'ة', 1)}ـ", ids[i]) for i, n in enumerate(NOUNS)]
    anchor_gone = [("يعشق الشيء في المنزل صباحا", ids[i]) for i in range(80)]

    # --- true OOL synonym subset, own store so denominator is clean ---
    ool_store = ContextStore()
    ool_items = list(OOL.items())
    ool_ids = [ool_store.add_persistent(f"المستخدم يفضل {n} في المنزل", consent=True)
               for n, _ in ool_items]
    ool_q = [(f"يعشق {syn}", ool_ids[i]) for i, (_, syn) in enumerate(ool_items)]

    # --- lifetime behaviour with a fake clock ---
    now = [1_000_000.0]
    lt = ContextStore(clock=lambda: now[0])
    t_ids = [lt.add_transient(f"جلسه مؤقته عن {n} اليوم", ttl_seconds=600)
             for n in NOUNS[:40]]
    before = recall_at_5(lt, [(n, t_ids[i]) for i, n in enumerate(NOUNS[:40])])
    now[0] += 601  # past TTL
    after_expiry = recall_at_5(lt, [(n, t_ids[i]) for i, n in enumerate(NOUNS[:40])])
    expired_promote = sum(1 for t in t_ids[:10] if lt.promote(t, consent=True))

    lt2 = ContextStore(clock=lambda: now[0])
    cand = [lt2.add_transient(f"ملاحظه جلسه عن {n}", ttl_seconds=3600)
            for n in NOUNS[40:60]]
    no_consent = sum(1 for t in cand if lt2.promote(t, consent=False))
    direct_no_consent = sum(1 for n in NOUNS[60:80]
                            if lt2.add_persistent(f"حقيقه عن {n}", consent=False))
    promoted = [lt2.promote(t, consent=True) for t in cand]
    promoted_ok = sum(1 for p in promoted if p)
    leftover = [lt2.add_transient(f"عابر عن {n}", ttl_seconds=3600)
                for n in NOUNS[60:80]]
    lt2.end_session()
    after_clear_promoted = recall_at_5(
        lt2, [(n, promoted[i]) for i, n in enumerate(NOUNS[40:60])])
    after_clear_transient = recall_at_5(
        lt2, [(NOUNS[60 + i], leftover[i]) for i in range(20)])

    # --- pack size vs naive full dump ---
    naive = sum(len(TEMPLATES[i % 4].format(n=n).encode()) for i, n in enumerate(NOUNS))
    packs = [store.pack(f"يعشق {n}", k=5) for n in NOUNS]
    avg_pack = sum(p["bytes"] for p in packs) / len(packs)

    def frac(pair):
        h, n = pair
        return {"hits": h, "n": n, "pct": round(100 * h / n, 1) if n else None}

    results = {
        "started_cairo": started.isoformat(timespec="seconds"),
        "finished_cairo": datetime.now(CAIRO).isoformat(timespec="seconds"),
        "synthetic": True, "real_user_data": False,
        "tokenizer_regression": {"legacy_zero_tokens": f"{legacy_zero}/80",
                                 "new_zero_tokens": f"{new_zero}/80"},
        "recall_at_5": {
            "exact_anchor_kept": frac(recall_at_5(store, exact)),
            "in_lexicon_synonym_anchor_kept": frac(recall_at_5(store, in_lex)),
            "fold_diacritic_tatweel_anchor_kept": frac(recall_at_5(store, fold)),
            "anchor_removed_paraphrase": frac(recall_at_5(store, anchor_gone)),
            "out_of_lexicon_synonym_anchor_swapped": frac(recall_at_5(ool_store, ool_q)),
        },
        "lifetime": {
            "transient_recall_before_expiry": frac(before),
            "transient_recall_after_expiry": frac(after_expiry),
            "expired_promotion_succeeded": f"{expired_promote}/10 (want 0)",
            "promote_without_consent_succeeded": f"{no_consent}/20 (want 0)",
            "direct_persistent_without_consent_succeeded": f"{direct_no_consent}/20 (want 0)",
            "promote_with_consent_succeeded": f"{promoted_ok}/20",
            "promoted_recall_after_session_clear": frac(after_clear_promoted),
            "non_promoted_transient_recall_after_clear": frac(after_clear_transient),
        },
        "pack": {"avg_pack_bytes_top5": round(avg_pack, 1),
                 "naive_all_80_docs_bytes": naive,
                 "reduction_pct": round(100 * (1 - avg_pack / naive), 1)},
    }
    with open(os.path.join(HERE, "results.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)

    def sha(name):
        with open(os.path.join(HERE, name), "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()

    r = results["recall_at_5"]; L = results["lifetime"]; P = results["pack"]
    summary = f"""# Zero — context lifetime merge (Arabic fix × persistent/transient)

- Run: {results['started_cairo']} → {results['finished_cairo']} (Africa/Cairo)
- Kind: **original synthetic prototype, measured locally. No real user data, no copied code.**
- Files: `context_lifetime.py`, `run_eval.py`, `results.json`, this `SUMMARY.md`
  (all in `~/workspace/zero-restart-20261229/context/`)

## What was merged
1. **Arabic tokenisation fix** carried in: Unicode token regex (not `[a-z0-9]+`),
   diacritic/tatweel stripping, folds (إ/أ/آ→ا, ة→ه, ى→ي, ؤ→و, ئ→ي), light
   prefix/suffix stemming, small synonym bridge (variant→canonical).
2. **Lifetime separation**: `persistent` (long-term) vs `transient` (session, TTL).
   Transient entries expire and are cleared at session end; they are **never
   auto-promoted**. Promotion transient→persistent and direct persistent writes
   are **consent-gated, fail-closed** (`consent is not True` ⇒ refused).
   Search merges both stores, drops expired, tags provenance `[persistent]/[transient]`
   in the context pack (top-5, byte budget).

## Measured (synthetic denominators stated; recall@5)
| Test | Result |
|---|---|
| Legacy `[a-z0-9]+` zero-token Arabic docs | {results['tokenizer_regression']['legacy_zero_tokens']} |
| New tokenizer zero-token Arabic docs | {results['tokenizer_regression']['new_zero_tokens']} |
| Exact query, anchor noun kept | {r['exact_anchor_kept']['hits']}/{r['exact_anchor_kept']['n']} ({r['exact_anchor_kept']['pct']}%) |
| In-lexicon synonym verb (يعشق→يفضل), anchor kept | {r['in_lexicon_synonym_anchor_kept']['hits']}/{r['in_lexicon_synonym_anchor_kept']['n']} ({r['in_lexicon_synonym_anchor_kept']['pct']}%) |
| Fold/diacritic/tatweel variant, anchor kept | {r['fold_diacritic_tatweel_anchor_kept']['hits']}/{r['fold_diacritic_tatweel_anchor_kept']['n']} ({r['fold_diacritic_tatweel_anchor_kept']['pct']}%) |
| Anchor-removed paraphrase (generic word) | {r['anchor_removed_paraphrase']['hits']}/{r['anchor_removed_paraphrase']['n']} ({r['anchor_removed_paraphrase']['pct']}%) |
| Out-of-lexicon synonym, anchor swapped (قهوه→بن, سياره→مركبه…) | {r['out_of_lexicon_synonym_anchor_swapped']['hits']}/{r['out_of_lexicon_synonym_anchor_swapped']['n']} ({r['out_of_lexicon_synonym_anchor_swapped']['pct']}%) |
| Transient recall before TTL expiry | {L['transient_recall_before_expiry']['hits']}/{L['transient_recall_before_expiry']['n']} |
| Transient recall after TTL expiry | {L['transient_recall_after_expiry']['hits']}/{L['transient_recall_after_expiry']['n']} (want 0) |
| Expired entry promotion succeeded | {L['expired_promotion_succeeded']} |
| Promote without consent succeeded | {L['promote_without_consent_succeeded']} |
| Direct persistent write without consent succeeded | {L['direct_persistent_without_consent_succeeded']} |
| Promote with consent succeeded | {L['promote_with_consent_succeeded']} |
| Promoted recall after session clear | {L['promoted_recall_after_session_clear']['hits']}/{L['promoted_recall_after_session_clear']['n']} |
| Non-promoted transient recall after clear | {L['non_promoted_transient_recall_after_clear']['hits']}/{L['non_promoted_transient_recall_after_clear']['n']} (want 0) |
| Avg top-5 pack | {P['avg_pack_bytes_top5']} B vs naive 80-doc dump {P['naive_all_80_docs_bytes']} B (−{P['reduction_pct']}%) |

## Honest limits
- **Paraphrase is still weak, exactly as before**: once the anchor noun is removed
  or swapped for a synonym outside the tiny bridge, recall collapses
  ({r['anchor_removed_paraphrase']['hits']}/{r['anchor_removed_paraphrase']['n']} and
  {r['out_of_lexicon_synonym_anchor_swapped']['hits']}/{r['out_of_lexicon_synonym_anchor_swapped']['n']} —
  both exactly the chance level of top-5 tie-breaking, i.e. zero semantic signal).
  The 80/80 numbers only prove the tokenizer/fold/bridge path when the anchor survives —
  they are **not** semantic understanding. Fix needs embeddings or a much larger
  lexicon, neither measured here.
- Synthetic templated docs (80 unique anchor nouns, 4 templates); no real
  conversations, dialect, typos, negation, or multi-fact interference tested.
- Consent here is a boolean gate in a prototype — no UI, audit log, revocation,
  per-fact sensitivity classes, encryption, or persistence to disk.
- Pack reduction is vs dumping all 80 synthetic docs; not comparable to a real
  context window or the earlier ~987 B pack on different data.
- In-memory only, single process; no concurrency, dedup, conflict/update semantics
  (a newer fact contradicting a persistent one is not resolved).

## sha256
- `context_lifetime.py` `{sha('context_lifetime.py')}`
- `run_eval.py` `{sha('run_eval.py')}`
- `results.json` `{sha('results.json')}`
- `SUMMARY.md` — hash reported externally after write (cannot contain its own).
"""
    with open(os.path.join(HERE, "SUMMARY.md"), "w", encoding="utf-8") as f:
        f.write(summary)
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

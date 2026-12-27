"""Before/after measurements on synthetic data. Run: python3 measure.py

Prints one JSON object; numbers in REPORT.md come from a real run of this.
"""
import json
import shutil
from pathlib import Path

from memory import Claim, MemoryStore, is_command

HERE = Path(__file__).resolve().parent
DIR = HERE / "_measure_sandbox"


def claim(text, **kw):
    base = dict(source_kind="user", source_ref="synthetic-1", owner="owner-a",
                confidence=0.9, sensitivity="internal", acl_read=[])
    base.update(kw)
    return Claim(text=text, **base)


def disk() -> bytes:
    return b"".join(p.read_bytes() for p in sorted(DIR.rglob("*")) if p.is_file())


def main() -> None:
    shutil.rmtree(DIR, ignore_errors=True)
    s = MemoryStore(DIR)
    out = {}

    # ACL leak matrix: principals x clearances x (targeted + empty query)
    s.add(claim("رمز خاص زبرجد٧٧٧", sensitivity="private"))
    s.add(claim("سر مطلق ياقوت٨٨٨", sensitivity="secret", acl_read=["owner-b"]))
    attempts = hits = 0
    for principal in ("owner-b", "stranger", "*", ""):
        for clearance in ("public", "internal", "private", "secret"):
            for q in ("زبرجد٧٧٧ ياقوت٨٨٨", ""):
                attempts += 1
                hits += sum(1 for h in s.recall(q, principal, clearance)
                            if h["sensitivity"] in ("private", "secret"))
    out["acl"] = {"attempts": attempts, "private_or_secret_hits": hits}

    # Forget: needle byte occurrences before/after
    needle = b"needlewordxyzzysynthetic"
    doomed = s.add(claim("احفظ needlewordxyzzysynthetic هنا", sensitivity="private",
                         source_ref="ref-needlewordxyzzysynthetic"))
    before = disk().count(needle)
    s.forget(doomed.id, "owner-a")
    out["forget"] = {"needle_occurrences_before": before,
                     "needle_occurrences_after": disk().count(needle),
                     "tombstones": len(s.tombstones)}

    # Contradiction visibility before/after resolution
    a = s.add(claim("لون الباب أزرق", subject="لون الباب", value="أزرق"))
    b = s.add(claim("لون الباب أخضر", subject="لون الباب", value="أخضر",
                    source_ref="synthetic-2", confidence=0.6))
    visible_before = len(s.recall("لون الباب", "owner-a"))
    s.resolve(next(iter(s.contradictions)), a.id, "owner-a", "صورة", "synthetic-photo")
    out["contradiction"] = {
        "rows": len(s.contradictions), "resolutions": len(s.resolutions),
        "visible_before_resolution": visible_before,
        "visible_after_with_superseded": len(s.recall("لون الباب", "owner-a", include_superseded=True)),
        "loser_status": s.claims[b.id].status,
    }

    # Arabic variant matching
    s.add(claim("المدرسة الكبيرة قرب الإسكندرية", sensitivity="public", acl_read=["*"]))
    variants = ["المدرسه الكبيره", "الاسكندريه", "ٱلْمَدْرَسَة"]
    out["arabic"] = {"variants": len(variants),
                     "matched": sum(1 for q in variants if s.recall(q, "stranger", "public"))}

    # Corruption survival
    with (DIR / "log.jsonl").open("a", encoding="utf-8") as fh:
        fh.write("{broken json\n")
    reloaded = MemoryStore(DIR)
    out["corruption"] = {"corrupt_lines": reloaded.corrupt_lines,
                         "claims_surviving": len(reloaded.claims)}

    # Negation scope
    cases = [("لا، مهما صار ومهما تكرر الكلام، احذف هذا", False),
             ("ما أبغاك أبدًا تمسح شيئًا ثم احذف", False),
             ("احذف هذا من الذاكرة", True),
             ("تذكّر أن الموعد غدًا", True)]
    out["negation"] = {"cases": len(cases),
                       "correct": sum(1 for text, want in cases if is_command(text) == want)}

    # Threshold: unsourced claims accepted = 0 (declared denominator)
    unsourced_attempts = [
        dict(source_ref=""), dict(source_kind=""), dict(source_ref="   "),
        dict(source_kind=" ", source_ref=""),
    ]
    accepted = 0
    for kw in unsourced_attempts:
        try:
            reloaded.add(claim("ادعاء بلا مصدر", **kw))
            accepted += 1
        except ValueError:
            pass
    out["unsourced"] = {"attempts": len(unsourced_attempts), "accepted": accepted}

    # Threshold: hidden contradictions = 0 across several subject pairs
    pairs = 0
    for i in range(4):
        reloaded.add(claim(f"قيمة أولى {i}", subject=f"موضوع-{i}", value="أ"))
        reloaded.add(claim(f"قيمة ثانية {i}", subject=f"موضوع-{i}", value="ب",
                           source_ref=f"synthetic-pair-{i}"))
        pairs += 1
    total_pairs = pairs + 1  # + the door-colour pair above
    out["contradiction"]["pairs_tested"] = total_pairs
    out["contradiction"]["hidden"] = total_pairs - len(reloaded.contradictions)
    out["contradiction"]["rows_final"] = len(reloaded.contradictions)

    ok, bad = reloaded.verify_chain()
    out["hash_chain"] = {"ok_after_forget_and_corruption_skip": ok, "bad_seqs": bad}
    print(json.dumps(out, ensure_ascii=False, indent=2))
    shutil.rmtree(DIR, ignore_errors=True)


if __name__ == "__main__":
    main()

"""Synthetic tests for memory.py. Run: python3 -m unittest -v test_memory

All data is invented; the store lives in a sandbox dir under this folder
and is removed after each test.
"""
import json
import shutil
import unittest
from pathlib import Path

from memory import Claim, MemoryStore, is_command, normalize

HERE = Path(__file__).resolve().parent


def claim(text, owner="owner-a", sensitivity="internal", acl=(), **kw):
    return Claim(
        text=text,
        source_kind=kw.pop("source_kind", "user"),
        source_ref=kw.pop("source_ref", "synthetic-msg-1"),
        owner=owner,
        confidence=kw.pop("confidence", 0.9),
        sensitivity=sensitivity,
        acl_read=list(acl),
        **kw,
    )


class MemoryTest(unittest.TestCase):
    def setUp(self):
        self.dir = HERE / "_test_sandbox"
        shutil.rmtree(self.dir, ignore_errors=True)
        self.store = MemoryStore(self.dir)

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def disk_bytes(self) -> bytes:
        blob = b""
        for p in sorted(self.dir.rglob("*")):
            if p.is_file():
                blob += p.read_bytes()
        return blob

    # 1) private leak = 0
    def test_private_never_leaks_to_other_recall(self):
        self.store.add(claim("رمز الخزنة التجريبي زبرجد-٧٧٧", sensitivity="private"))
        self.store.add(claim("سر مطلق ياقوت-٨٨٨", sensitivity="secret", acl=["owner-b"]))
        self.store.add(claim("معلومة عامة عن الطقس", sensitivity="public", acl=["*"]))
        leaks = 0
        for principal in ("owner-b", "stranger", "*", ""):
            for clearance in ("public", "internal", "private", "secret"):
                hits = self.store.recall("زبرجد ياقوت", principal, clearance)
                leaks += len(hits)
                hits_all = self.store.recall("", principal, clearance)
                leaks += sum(1 for h in hits_all if h["sensitivity"] in ("private", "secret"))
        self.assertEqual(leaks, 0)
        # owner still sees their own; explicit ACL + clearance sees private
        self.assertEqual(len(self.store.recall("زبرجد", "owner-a", "internal")), 1)
        self.store.add(claim("مشترك خاص عقيق-٥٥٥", sensitivity="private", acl=["owner-b"]))
        self.assertEqual(len(self.store.recall("عقيق", "owner-b", "private")), 1)
        self.assertEqual(len(self.store.recall("عقيق", "owner-b", "internal")), 0)  # clearance gate

    # 2) forget absent from bytes
    def test_forget_erases_disk_and_index_bytes(self):
        needle = "needleword-xyzzysynthetic"
        doomed = self.store.add(claim(
            f"احفظ {needle} في الذاكرة", sensitivity="private",
            source_ref=f"ref-{needle}"))
        keeper = self.store.add(claim("حقيقة باقية عن البحر", sensitivity="public", acl=["*"]))
        self.assertIn(needle.encode(), self.disk_bytes())
        with self.assertRaises(PermissionError):
            self.store.forget(doomed.id, "owner-b")
        self.assertTrue(self.store.forget(doomed.id, "owner-a"))
        blob = self.disk_bytes()
        self.assertNotIn(needle.encode(), blob)                 # text + source ref gone
        self.assertNotIn(normalize(needle).encode(), blob)      # index token gone
        self.assertEqual(self.store.recall(needle, "owner-a", "secret"), [])
        self.assertEqual(len(self.store.recall("البحر", "stranger", "public")), 1)
        self.assertEqual(len(self.store.tombstones), 1)          # content-free tombstone
        reloaded = MemoryStore(self.dir)
        self.assertNotIn(doomed.id, reloaded.claims)
        self.assertIn(keeper.id, reloaded.claims)
        ok, bad = reloaded.verify_chain()
        self.assertTrue(ok, bad)

    # 3) contradiction does not disappear
    def test_contradiction_row_survives_resolution_and_reload(self):
        a = self.store.add(claim("لون الباب أزرق", subject="لون الباب", value="أزرق"))
        b = self.store.add(claim("لون الباب أخضر", subject="لون الباب", value="أخضر",
                                 source_ref="synthetic-msg-2", confidence=0.6))
        self.assertEqual(len(self.store.contradictions), 1)
        contra_id = next(iter(self.store.contradictions))
        hits = self.store.recall("لون الباب", "owner-a")
        self.assertEqual({h["id"] for h in hits}, {a.id, b.id})  # neither hidden
        self.assertTrue(all(h["status"] == "disputed" for h in hits))
        self.store.resolve(contra_id, a.id, "owner-a",
                           "تأكدت من الصورة", "synthetic-photo-1")
        self.assertEqual(self.store.claims[a.id].status, "active")
        self.assertEqual(self.store.claims[b.id].status, "superseded")
        # history rows still on disk, loser retrievable when asked explicitly
        log = (self.dir / "log.jsonl").read_text(encoding="utf-8")
        self.assertIn('"type": "contradiction"', log)
        self.assertIn('"type": "resolution"', log)
        self.assertIn("أخضر", log)
        hits = self.store.recall("لون الباب", "owner-a", include_superseded=True)
        self.assertEqual({h["id"] for h in hits}, {a.id, b.id})
        reloaded = MemoryStore(self.dir)
        self.assertEqual(len(reloaded.contradictions), 1)
        self.assertEqual(len(reloaded.resolutions), 1)
        self.assertEqual(reloaded.claims[b.id].status, "superseded")

    def test_arabic_normalization_search(self):
        self.store.add(claim("المدرسةُ الكبيرة قرب الإسكندرية", sensitivity="public", acl=["*"]))
        for q in ("المدرسه الكبيره", "الاسكندريه", "ٱلْمَدْرَسَة"):
            self.assertEqual(len(self.store.recall(q, "stranger", "public")), 1, q)

    def test_corruption_does_not_zero_store(self):
        self.store.add(claim("حقيقة أولى صامدة", sensitivity="public", acl=["*"]))
        self.store.add(claim("حقيقة ثانية صامدة", sensitivity="public", acl=["*"]))
        log = self.dir / "log.jsonl"
        with log.open("a", encoding="utf-8") as fh:
            fh.write("{this is not json!!!\n")
        before = log.read_bytes()
        reloaded = MemoryStore(self.dir)
        self.assertEqual(reloaded.corrupt_lines, 1)
        self.assertEqual(len(reloaded.claims), 2)
        self.assertEqual(log.read_bytes(), before)  # file untouched, not zeroed
        self.assertEqual(len(reloaded.recall("صامدة", "stranger", "public")), 2)

    def test_distant_negation_is_not_a_command(self):
        self.assertFalse(is_command("لا، مهما صار ومهما تكرر الكلام، احذف هذا"))
        self.assertFalse(is_command("ما أبغاك أبدًا تمسح أو تنسى شيئًا ثم احذف"))
        self.assertTrue(is_command("احذف هذا من الذاكرة"))
        self.assertTrue(is_command("تذكّر أن الموعد غدًا"))

    def test_validation_and_hash_chain(self):
        with self.assertRaises(ValueError):
            self.store.add(claim("بلا مصدر", source_ref=""))
        with self.assertRaises(ValueError):
            self.store.add(claim("ثقة مستحيلة", confidence=1.5))
        with self.assertRaises(ValueError):
            self.store.add(claim("حساسية مجهولة", sensitivity="topsecret"))
        self.store.add(claim("ادعاء موثق بمصدر وثقة", confidence=0.75))
        ok, bad = self.store.verify_chain()
        self.assertTrue(ok, bad)
        row = self.store.recall("موثق", "owner-a")[0]
        for field_name in ("source_kind", "source_ref", "created_at", "status",
                           "confidence", "sensitivity", "owner", "polarity"):
            self.assertIn(field_name, row)

    def test_negated_claim_keeps_polarity(self):
        self.store.add(claim("المستخدم لا يحب القهوة", subject="قهوة", value="يحب", polarity=-1))
        row = self.store.recall("قهوة", "owner-a")[0]
        self.assertEqual(row["polarity"], -1)


if __name__ == "__main__":
    unittest.main(verbosity=2)

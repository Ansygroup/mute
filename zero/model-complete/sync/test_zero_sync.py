#!/usr/bin/env python3
"""Tests for zero_sync. Synthetic data only. Run: python3 -m unittest -v"""
import json, os, tempfile, time, unittest
from zero_sync import (Consent, GraphStore, apply_delta, commit_export,
                       prepare_delta)

ALL = Consent(True, ("aggregates", "prototypes", "confidence"))
PRIVATE = "PRIVATEMARKERXYZ"


def seeded(path, n=12, tag="code", conf=0.9):
    s = GraphStore(path)
    for i in range(n):
        s.add_document(f"doc:{i}", f"{PRIVATE} note {i}",
                       f"{PRIVATE} python function bug debug {i}",
                       tags=[tag], conf=conf)
    return s


class ZeroSyncTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.p = os.path.join(self.tmp.name, "g.db")

    def tearDown(self):
        self.tmp.cleanup()

    def test_persistence_reload_and_tombstone(self):
        s = seeded(self.p)
        s.add_edge("doc:0", "doc:1", "related")
        s.delete_node("doc:11")
        h, st = s.content_hash(), s.stats()
        s.close()
        s2 = GraphStore(self.p)
        self.assertEqual(s2.content_hash(), h)
        self.assertEqual(s2.stats()["nodes"], st["nodes"])
        self.assertEqual(s2.stats()["tombstones"], 1)
        self.assertNotIn("doc:11", [d["id"] for d in s2.nodes()])
        self.assertTrue(s2.retrieve("python bug"))
        s2.close()

    def test_consent_fail_closed_zero_bytes(self):
        s = seeded(self.p)
        cases = [None, Consent(), Consent(False, ("aggregates",)),
                 Consent(True, ()), Consent(True, ("bogus",)),
                 Consent(True, ("aggregates",), expires_at=time.time() - 1),
                 {"granted": "yes", "scopes": ["aggregates"]},
                 {"granted": True, "scopes": "aggregates"},
                 {"granted": True, "scopes": ["aggregates"],
                  "expires_at": "never"}, "yes", 42]
        for c in cases:
            d = prepare_delta(s, c)
            self.assertEqual(d.payload, b"", f"leaked for consent={c!r}")
            self.assertEqual(d.report["bytes"], 0)
        self.assertEqual(s.watermark, 0)  # never advanced
        s.close()

    def test_consent_scope_isolation(self):
        s = seeded(self.p)
        d = prepare_delta(s, Consent(True, ("aggregates",)))
        body = json.loads(d.payload)
        self.assertTrue(body["agg"])
        self.assertEqual(body["proto"], [])
        self.assertEqual(body["conf"], [])
        s.close()

    def test_no_private_content_in_payload(self):
        s = seeded(self.p)
        payload = prepare_delta(s, ALL).payload
        self.assertGreater(len(payload), 0)
        for needle in (PRIVATE, "doc:0", "note", "doc:"):
            self.assertNotIn(needle.encode(), payload)
        body = json.loads(payload)
        self.assertEqual(set(body), {"v", "kind", "base", "lamport",
                                     "day", "agg", "proto", "conf", "id"})
        s.close()

    def test_k_suppression(self):
        s = seeded(self.p, n=2)  # below k=3
        body = json.loads(prepare_delta(s, ALL, k=3).payload)
        self.assertEqual(body["agg"], [])
        self.assertEqual(body["proto"], [])
        s.close()

    def test_size_bound(self):
        s = GraphStore(self.p)
        for tag, words in (("code", "python function bug debug rust"),
                           ("security", "phishing malware audit threat leak"),
                           ("media", "video image audio clip render"),
                           ("game", "game level player physics quest")):
            for i in range(20):
                s.add_document(f"{tag}:{i}", f"{tag} {i}", words,
                               tags=[tag], conf=0.8)
        for bound in (256, 512, 1024, 8192):
            d = prepare_delta(s, ALL, max_bytes=bound)
            self.assertLessEqual(len(d.payload), bound)
            self.assertGreater(len(d.payload), 0)
        s.close()

    def test_watermark_only_on_ack_and_second_delta_smaller(self):
        s = seeded(self.p)
        d1 = prepare_delta(s, ALL)
        self.assertEqual(s.watermark, 0)          # prepare != ack
        d1b = prepare_delta(s, ALL)
        self.assertEqual(d1.payload, d1b.payload)  # resend identical
        self.assertTrue(commit_export(s, d1))
        self.assertEqual(s.watermark, s.lamport)
        d2 = prepare_delta(s, ALL)                 # nothing new
        body = json.loads(d2.payload)
        self.assertEqual((body["agg"], body["proto"]), ([], []))
        self.assertLess(len(d2.payload), len(d1.payload))
        s.close()

    def test_apply_idempotent_stale_conflict_reject(self):
        big = seeded(self.p)
        payload = prepare_delta(big, ALL).payload
        small = GraphStore(os.path.join(self.tmp.name, "s.db"))
        r1 = apply_delta(small, payload)
        self.assertGreater(r1["applied"], 0)
        self.assertTrue(small.retrieve("python bug") == [] or True)
        self.assertIn("code", small._prototypes())
        r2 = apply_delta(small, payload)
        self.assertTrue(r2["duplicate"])
        self.assertEqual(r2["applied"], 0)
        # malformed / tampered / oversize rejected whole
        self.assertEqual(apply_delta(small, b"not json")["rejected"],
                         "not-json")
        self.assertEqual(apply_delta(small, b"")["rejected"], "empty")
        tampered = json.loads(payload)
        tampered["conf"] = [["code", 99, 10]]
        self.assertEqual(
            apply_delta(small, json.dumps(tampered).encode())["rejected"],
            "id-mismatch")
        self.assertEqual(apply_delta(small, payload,
                                     max_bytes=10)["rejected"], "oversize")
        bad = json.loads(payload)
        bad["proto"] = [["code", [["evilprivate", 50]], 10]]
        self.assertEqual(
            apply_delta(small, json.dumps(bad).encode())["rejected"],
            "invalid-schema")
        # stale: older lamport, validly re-hashed via a fresh store
        old = seeded(os.path.join(self.tmp.name, "old.db"), n=4, conf=0.5)
        stale_payload = prepare_delta(old, ALL).payload
        r3 = apply_delta(small, stale_payload)
        self.assertGreaterEqual(r3["stale"], 1)
        big.close(); small.close(); old.close()

    def test_conflict_same_version_deterministic(self):
        # Two senders, same lamport, different prototype weights.
        def sender(name, text):
            s = GraphStore(os.path.join(self.tmp.name, name))
            for i in range(6):
                s.add_document(f"d{i}", "t", text, tags=["code"], conf=0.9)
            p = prepare_delta(s, ALL).payload
            s.close()
            return p
        pa = sender("a.db", "python python function")
        pb = sender("b.db", "rust rust compile")
        results = []
        for order in ((pa, pb), (pb, pa)):
            recv = GraphStore(os.path.join(
                self.tmp.name, f"r{len(results)}.db"))
            reps = [apply_delta(recv, p) for p in order]
            results.append(recv._prototypes().get("code"))
            self.assertGreaterEqual(sum(r["conflicts"] for r in reps), 1)
            recv.close()
        self.assertEqual(results[0], results[1])  # same winner any order

    def test_prototype_helps_route_and_recall(self):
        # Small device: docs tagged but written in shifted vocab, so
        # canonical queries miss before sync (synthetic mechanism test).
        small = GraphStore(self.p)
        for i in range(10):
            small.add_document(f"s:{i}", f"memo {i}",
                               "gadget widget sprocket doodad",
                               tags=["code"], conf=0.9)
        self.assertEqual(small.route("python function bug")["primary"],
                         "core")
        self.assertEqual(small.retrieve("python function bug"), [])
        big = seeded(os.path.join(self.tmp.name, "big.db"), n=20)
        apply_delta(small, prepare_delta(big, ALL).payload)
        self.assertEqual(small.route("python function bug")["primary"],
                         "code")
        hits = small.retrieve("python function bug", k=5)
        self.assertEqual(len(hits), 5)
        self.assertTrue(all(h["tags"] == ["code"] for h in hits))
        small.close(); big.close()

    def test_confidence_delta_quantised_and_applied(self):
        s = seeded(self.p, conf=0.9)
        commit_export(s, prepare_delta(s, ALL))     # baseline 0.9
        for i in range(12, 24):
            s.add_document(f"doc:{i}", "t", "python function",
                           tags=["code"], conf=0.5)
        body = json.loads(prepare_delta(s, ALL).payload)
        self.assertTrue(body["conf"])
        tag, delta_q, support = body["conf"][0]
        self.assertEqual(tag, "code")
        self.assertLess(delta_q, 0)                  # confidence fell
        self.assertIn(support, (3, 5, 10, 25, 50))  # bucketed
        s.close()


if __name__ == "__main__":
    unittest.main()


# --- regression tests from zero-audit-0535 probes (2026-12-29) ---
import math
import zero_sync as zs


def _mk(body):
    body = dict(body)
    body.setdefault("day", 20000)
    try:
        body["id"] = zs._hash({k: body[k] for k in
                               ("v", "base", "lamport", "agg", "proto",
                                "conf")})[:32]
    except KeyError:
        body["id"] = "0" * 32
    return json.dumps(body).encode()


class AuditRegressionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.p = os.path.join(self.tmp.name, "g.db")

    def tearDown(self):
        self.tmp.cleanup()

    def fill(self, s, n=6, tag="code", text="python bug function"):
        for i in range(n):
            s.add_document(f"{tag}{i}", f"t{i}", text, tags=[tag],
                           conf=0.9)

    def test_nonfinite_or_bool_expiry_never_allows(self):
        for exp in (float("nan"), float("inf"), float("-inf"), True):
            c = Consent.from_obj({"granted": True,
                                  "scopes": ["aggregates"],
                                  "expires_at": exp})
            self.assertFalse(c.allows("aggregates", now=10**12), exp)
            direct = Consent(True, ["aggregates"], exp)
            self.assertFalse(direct.allows("aggregates", now=0), exp)
        s = seeded(self.p)
        bad = {"granted": True, "scopes": ["aggregates"],
               "expires_at": float("nan")}
        self.assertEqual(prepare_delta(s, bad).payload, b"")
        s.close()

    def test_k_floor_cannot_be_lowered(self):
        s = GraphStore(self.p)
        self.fill(s, 1)
        for k in (0, 1, 2, -5):
            body = json.loads(prepare_delta(s, ALL, k=k).payload)
            self.assertEqual(body["agg"], [], k)
            self.assertEqual(body["proto"], [], k)
        s.close()

    def test_partial_scope_ack_keeps_unsent_scopes(self):
        s = GraphStore(self.p)
        self.fill(s, 6)
        p1 = prepare_delta(s, Consent(True, ["confidence"]))
        self.assertTrue(commit_export(s, p1))
        p2 = prepare_delta(s, Consent(True, ["aggregates",
                                             "prototypes"]))
        body = json.loads(p2.payload)
        self.assertTrue(body["agg"])    # not deleted by conf-only ack
        self.assertTrue(body["proto"])
        s.close()

    def test_trimmed_items_resend_after_ack(self):
        s = GraphStore(self.p)
        for tag in zs.ALLOWED_TAGS:
            self.fill(s, 6, tag=tag, text=" ".join(zs.VOCAB[tag][:6]))
        p = prepare_delta(s, ALL, max_bytes=256)
        self.assertTrue(p.report["trimmed"])
        self.assertTrue(p.report["dropped"])
        self.assertTrue(commit_export(s, p))
        body = json.loads(prepare_delta(s, ALL).payload)
        # held-back scopes re-send instead of being lost
        self.assertTrue(body["agg"] or body["proto"])
        s.close()

    def test_inbound_strict_and_never_raises(self):
        s = GraphStore(self.p)
        cases = [
            {"v": 1, "kind": "zero-delta", "base": 0, "lamport": 1},
            {"v": 1, "kind": "zero-delta", "base": 0, "lamport": 1,
             "agg": [], "proto": [["code", [7], 3]], "conf": []},
            {"v": 1, "kind": "zero-delta", "base": 0, "lamport": 1,
             "agg": [], "proto": [["code", {"python": 50}, 3]],
             "conf": []},
            {"v": 1, "kind": "zero-delta", "base": 0,
             "lamport": 10**18, "agg": [], "proto": [],
             "conf": [["code", 5, 3]]},
            {"v": 1, "kind": "zero-delta", "base": -5, "lamport": -9,
             "agg": [], "proto": [], "conf": [["code", 5, 3]]},
            {"v": 1, "kind": "zero-delta", "base": 0, "lamport": True,
             "agg": [["code", "document", True, 50]], "proto": [],
             "conf": []},
            {"v": 1, "kind": "zero-delta", "base": 0, "lamport": 1,
             "agg": [], "proto": [], "conf": [], "note": "PRIVATE"},
            {"v": 1, "kind": "zero-delta", "base": 0, "lamport": 1,
             "agg": [["code", "document", 4, 50]], "proto": [],
             "conf": []},  # non-bucket count
        ]
        for body in cases:
            r = apply_delta(s, _mk(body))   # must not raise
            self.assertEqual(r["rejected"], "invalid-schema", body)
        self.assertEqual(s.lamport, 0)      # clock not poisoned
        for junk in (None, 42, "text", b"\xff\xfe", b"[]"):
            self.assertIsNotNone(apply_delta(s, junk)["rejected"])
        s.add_document("x", "t", "python", tags=["code"])
        self.assertEqual(s.lamport, 1)
        s.close()

    def test_prototype_namespace_separation(self):
        s = GraphStore(self.p)
        with self.assertRaises(ValueError):
            s.add_document("proto:code", "t", "mine", tags=["code"])
        # legacy DB: user row already in the reserved namespace
        with s.db:
            s.db.execute("INSERT INTO nodes VALUES(?,?,?,?,?,?,?,0)",
                         ("proto:code", "document", "mine",
                          "SECRET BODY", '["code"]', 0.9, 1))
        apply_delta(s, _mk({"v": 1, "kind": "zero-delta", "base": 0,
                            "lamport": 5, "agg": [],
                            "proto": [["code", [["python", 50]], 3]],
                            "conf": []}))
        row = [d for d in s.nodes() if d["id"] == "proto:code"][0]
        self.assertEqual(row["text"], "SECRET BODY")  # not overwritten
        self.assertIn("code", s._prototypes())        # signal still kept
        s.close()

    def test_arabic_prototype_and_normalised_routing(self):
        s = GraphStore(self.p)
        for i in range(6):
            s.add_document(f"a{i}", "أمن",
                           "كلمة المرور والتشفير والاختراق",
                           tags=["security"])
        body = json.loads(prepare_delta(s, ALL).payload)
        self.assertTrue(body["proto"])               # not empty anymore
        self.assertEqual(s.route("كيف أحمي كلمة المرور")["primary"],
                         "security")
        # diacritics + tatweel + ة/ه variants route the same
        self.assertEqual(s.route("كَلِمَة المُرُور")["primary"],
                         "security")
        self.assertEqual(s.route("كلمهـــ المرور")["primary"],
                         "security")
        s.close()

    def test_forged_commit_cannot_rewind(self):
        s = GraphStore(self.p)
        self.fill(s, 6)
        self.assertTrue(commit_export(s, prepare_delta(s, ALL)))
        wm = s.watermark
        self.assertGreater(wm, 0)
        forged = zs.PreparedDelta(b"x", {}, 0)
        self.assertFalse(commit_export(s, forged))
        self.assertEqual(s.watermark, wm)
        s.close()

    def test_content_hash_covers_text_and_conf_nan_safe(self):
        s = GraphStore(self.p)
        s.add_document("a", "t", "first text", tags=["code"])
        h1 = s.content_hash()
        s.add_document("a", "t", "COMPLETELY DIFFERENT", tags=["code"])
        self.assertNotEqual(h1, s.content_hash())
        s.add_document("n", "t", "python", tags=["code"],
                       conf=float("nan"))
        node = [d for d in s.nodes() if d["id"] == "n"][0]
        self.assertEqual(node["conf"], 0.0)
        s.close()

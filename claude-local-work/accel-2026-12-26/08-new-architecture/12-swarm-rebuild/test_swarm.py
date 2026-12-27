"""Synthetic-only tests for the original Swarm Rebuild slice."""
import os
import tempfile
import unittest

from swarm import DONE, FAILED, PENDING, StopToken, rebuild, scan_project


def make_project(root):
    """Synthetic project: a <- b <- d, a <- c, e independent."""
    files = {
        "a.py": "# base\nx = 1\n\ny = 2\n",
        "b.py": "# depends: a.py\nfrom a import x\n",
        "c.py": "# depends: a.py\nfrom a import y\n",
        "d.py": "# depends: b.py\n# depends: c.py\nz = 3\n",
        "e.md": "# notes\nhello\n",
        "sub/f.txt": "deep\nfile\n",
    }
    for rel, body in files.items():
        path = os.path.join(root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(body)
    return files


class SwarmRebuildTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        make_project(self.tmp.name)

    def test_scan_surfaces_and_indicators(self):
        surfaces = scan_project(self.tmp.name)
        self.assertEqual([s.name for s in surfaces],
                         ["a.py", "b.py", "c.py", "d.py", "e.md", "sub/f.txt"])
        a = surfaces[0].indicators()
        for key in ("kind", "bytes", "lines", "blank", "comments",
                    "depth", "sha12", "depends", "density"):
            self.assertIn(key, a)
        self.assertEqual(surfaces[3].depends, ["b.py", "c.py"])
        self.assertEqual(surfaces[5].depth, 1)

    def test_workers_take_only_ready_and_order_is_topological(self):
        r = rebuild(self.tmp.name, workers=3)
        order = r["completion_order"]
        self.assertEqual(sorted(order),
                         ["a.py", "b.py", "c.py", "d.py", "e.md", "sub/f.txt"])
        pos = {n: i for i, n in enumerate(order)}
        self.assertLess(pos["a.py"], pos["b.py"])
        self.assertLess(pos["a.py"], pos["c.py"])
        self.assertLess(pos["b.py"], pos["d.py"])
        self.assertLess(pos["c.py"], pos["d.py"])
        # real rebuild: artifacts carry source hash header + body
        self.assertIn("# rebuilt-from a.py sha12=", r["artifacts"]["a.py"])
        self.assertIn("x = 1", r["artifacts"]["a.py"])

    def test_drawing_per_surface_and_disabling_changes_nothing(self):
        on = rebuild(self.tmp.name, workers=3, draw=True)
        off = rebuild(self.tmp.name, workers=3, draw=False)
        self.assertEqual(len(on["drawings"]), 6)          # one per surface
        self.assertIn("a.py", on["board"])
        self.assertEqual(off["drawings"], {})
        self.assertEqual(off["board"], "")
        # same result AND same order with drawing off
        self.assertEqual(on["completion_order"], off["completion_order"])
        self.assertEqual(on["result_sha256"], off["result_sha256"])
        self.assertEqual(on["artifacts"], off["artifacts"])

    def test_stop_reaches_workers_and_nothing_after_stop_completes(self):
        token = StopToken()

        def stop_after_first(name, swarm):
            token.stop("user pressed stop")

        r = rebuild(self.tmp.name, workers=1, stop_token=token,
                    on_task_done=stop_after_first)
        self.assertEqual(len(r["completion_order"]), 1)
        self.assertTrue(all(w["saw_stop"] for w in r["workers"].values()
                            if w["alive"]))
        not_done = [n for n, s in r["statuses"].items() if s != DONE]
        self.assertEqual(len(not_done), 5)
        for n in not_done:
            self.assertNotIn(n, r["artifacts"])

    def test_fallen_worker_does_not_complete_task(self):
        # w1 takes first ready task (a.py) and falls on it; no retries.
        r = rebuild(self.tmp.name, workers=2, crash_on={"a.py": "w1"},
                    max_retries=0)
        self.assertEqual(r["statuses"]["a.py"], FAILED)
        self.assertNotIn("a.py", r["completion_order"])
        self.assertNotIn("a.py", r["artifacts"])
        self.assertFalse(r["workers"]["w1"]["alive"])
        # dependents of a fallen task never run
        for dep in ("b.py", "c.py", "d.py"):
            self.assertEqual(r["statuses"][dep], PENDING)
        # independent surfaces still rebuilt by the surviving worker
        self.assertIn("e.md", r["completion_order"])

    def test_fallen_worker_task_can_be_retried_by_another(self):
        r = rebuild(self.tmp.name, workers=2, crash_on={"a.py": "w1"},
                    max_retries=1)
        self.assertEqual(r["statuses"]["a.py"], DONE)
        self.assertIn("d.py", r["completion_order"])  # chain unlocked

    def test_unknown_dependency_is_ignored_not_fatal(self):
        with open(os.path.join(self.tmp.name, "g.py"), "w") as fh:
            fh.write("# depends: missing.py\nq = 0\n")
        r = rebuild(self.tmp.name, workers=2)
        self.assertEqual(r["statuses"]["g.py"], DONE)


if __name__ == "__main__":
    unittest.main(verbosity=2)

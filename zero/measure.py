"""Local measurement of our own new Zero modules. Synthetic inputs only."""
import json
import unittest

from measure_gate import run_gate
from memory import Fact, Memory


def main():
    bench = [f"context-line-{i % 300}" for i in range(3000)]
    gate = run_gate(
        recorded=[["a", "b", "a"], ["ميوت", "زيرو", "ميوت"]],
        edge=[[], [""], ["x"]],
        held_out=[["ابغى", "أريد", "ابغى"], list("aabca")],
        bench_arg=bench,
        runs=30,
    )
    m = Memory()
    for i in range(48):
        m.add(Fact(f"d{i}", f"موضوع{i}", "يرتبط", f"موضوع{i + 1}",
                   source="synthetic", confidence=0.9, recorded_at=2026))
    bridge = [f.fid for f in m.search(["موضوع0"], top=5)]
    suite = unittest.defaultTestLoader.discover(".", pattern="test_*.py")
    result = unittest.TextTestRunner(verbosity=0).run(suite)
    out = {
        "gate": gate,
        "memory_bridge_top5": bridge,
        "tests_run": result.testsRun,
        "tests_passed": result.testsRun - len(result.failures) - len(result.errors),
        "limits": [
            "synthetic local measurement of our own modules only",
            "no trained Zero weights; generation still unproven",
            "no iPhone 11, Windows, or battery claim",
        ],
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))
    with open("results.json", "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=2)
        fh.write("\n")


if __name__ == "__main__":
    main()

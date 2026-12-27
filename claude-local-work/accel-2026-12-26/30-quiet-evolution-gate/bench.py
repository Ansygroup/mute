#!/usr/bin/env python3
"""Run the Rust quiet-evolution gate, then independently verify its
held-out answers by recounting term occurrences in Ansy's real files
with a separate Python tokenizer. No originals are modified."""
import json, os, re, subprocess, sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
TOKEN = re.compile(r"[A-Za-z0-9\u0621-\u064A\u0660-\u0669]+")

def main():
    env = dict(os.environ, PATH=f"{Path.home()}/.cargo/bin:" + os.environ["PATH"])
    subprocess.run(["cargo", "test", "--offline", "--quiet"], cwd=HERE, env=env, check=True)
    subprocess.run(["cargo", "build", "--offline", "--release", "--quiet"], cwd=HERE, env=env, check=True)
    out = subprocess.run([str(HERE / "target/release/quiet-evolution-gate"), str(ROOT), str(HERE)],
                         capture_output=True, text=True, check=True)
    res = json.loads((HERE / "results.json").read_text())

    # independent recount over the same authored corpus
    counts = Counter()
    nfiles = nbytes = 0
    for p in sorted(ROOT.rglob("*")):
        if not p.is_file() or HERE.name in p.parts or "target" in p.parts:
            continue
        if p.suffix.lower() not in {".md", ".rs", ".py", ".json", ".txt", ".toml"}:
            continue
        data = p.read_bytes()
        if not (0 < len(data) < 2_000_000):
            continue
        nfiles += 1; nbytes += len(data)
        counts.update(t.lower() for t in TOKEN.findall(data.decode("utf-8", "replace")))

    checked = mismatches = 0
    for line in (HERE / "answers.tsv").read_text().splitlines()[1:]:
        term, expected, baseline, candidate = line.split("\t")
        mine = counts.get(term, 0)
        checked += 1
        if not (mine == int(expected) == int(baseline) == int(candidate)):
            mismatches += 1
            print("MISMATCH", term, mine, expected, baseline, candidate)

    dec = {d["id"]: d["accepted"] for d in res["decisions"]}
    checks = {
        "corpus_files_match": nfiles == res["corpus_files"],
        "corpus_bytes_match": nbytes == res["corpus_bytes"],
        "heldout_answers_independently_exact": mismatches == 0 and checked == res["heldout_tasks"],
        "good_proposal_accepted": dec.get("index-shortcut") is True,
        "wrong_learning_rejected": dec.get("wrong-learned-rule") is False,
        "stale_cache_rejected": dec.get("stale-cache") is False,
        "speed_chaser_rejected": dec.get("speed-chaser") is False,
        "bloat_rejected": dec.get("bloated-index") is False,
        "quality_kept": res["candidate_index"]["correct"] == res["baseline"]["correct"] == res["heldout_tasks"],
        "cost_lower": res["candidate_index"]["cost_bytes"] < res["baseline"]["cost_bytes"],
        "cache_cap_held": res["cache"]["bytes_after_flood"] <= res["cache"]["cap"],
        "cache_ttl_and_stale": res["cache"]["expired_at_boundary_is_none"] and res["cache"]["stale_served_is_none"],
        "rollback_ok": res["rollback_ok"] and res["reaccepted_same_hash"],
        "only_good_active": res["final_active"] == ["index-shortcut"],
    }
    print(json.dumps({"independent_checked": checked, "mismatches": mismatches,
                      "checks": checks, "all_pass": all(checks.values())},
                     ensure_ascii=False, indent=2))
    if not all(checks.values()):
        sys.exit(1)

if __name__ == "__main__":
    main()

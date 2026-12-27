#!/usr/bin/env python3
"""Muse-method proxy: coordinator slice cards + worker waves + verifier summary.

Deterministic local proxy only. This is NOT the Muse product and uses no LLM:
it simulates the orchestration shape (brief repeated per slice, slice cards,
8 workers claiming 12 slices, summaries back to coordinator) with code doing
the same rebuild work Mute's Rust slice does, on identical input.
"""
import hashlib, json, os, sys
from concurrent.futures import ThreadPoolExecutor

BRIEF = (
    "Task: rebuild every surface in your slice. Respect declared dependencies. "
    "Return counts and a hash of artifacts as evidence; unsupported is not done. "
    "Constraints: local only, synthetic data, no network, no publishing."
)
SLICES = 12
WORKERS = 8

def scan(root):
    surfaces = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
        for fn in sorted(filenames):
            if fn.startswith("."):
                continue
            path = os.path.join(dirpath, fn)
            rel = os.path.relpath(path, root).replace(os.sep, "/")
            raw = open(path, "rb").read()
            text = raw.decode("utf-8", "replace")
            lines = text.splitlines()
            depends = sorted({
                ln.strip().lstrip("#").strip()[len("depends:"):].strip()
                for ln in lines
                if ln.strip().startswith("# depends:")
            })
            surfaces.append({
                "name": rel, "bytes": len(raw), "lines": len(lines),
                "blank": sum(1 for ln in lines if not ln.strip()),
                "comments": sum(1 for ln in lines if ln.strip().startswith("#")),
                "sha12": hashlib.sha256(raw).hexdigest()[:12],
                "depends": depends,
            })
    surfaces.sort(key=lambda s: s["name"])
    return surfaces

def rebuild_one(root, surface):
    raw = open(os.path.join(root, surface["name"]), "rb").read()
    text = raw.decode("utf-8", "replace")
    out = [f"# rebuilt-from {surface['name']} sha12={surface['sha12']}"]
    out += [ln.rstrip() for ln in text.splitlines()]
    out.append(f"# end {surface['name']}")
    return "\n".join(out) + "\n"

def run_slice(args):
    root, card = args
    artifacts = {}
    for surface in card["files"]:
        artifacts[surface["name"]] = rebuild_one(root, surface)
    digest = hashlib.sha256()
    for name in sorted(artifacts):
        digest.update(name.encode()); digest.update(artifacts[name].encode())
    summary = {
        "slice": card["slice"], "files": len(card["files"]),
        "lines": sum(s["lines"] for s in card["files"]),
        "blank": sum(s["blank"] for s in card["files"]),
        "comments": sum(s["comments"] for s in card["files"]),
        "slice_sha256": digest.hexdigest(),
    }
    return summary, artifacts

def main():
    root = sys.argv[1]
    surfaces = scan(root)
    # Coordinator: 12 slice cards, each worker also receives the brief.
    chunk = (len(surfaces) + SLICES - 1) // SLICES
    cards = []
    card_bytes = 0
    for i in range(SLICES):
        files = surfaces[i * chunk:(i + 1) * chunk]
        if not files:
            continue
        card = {"slice": i, "goal": "rebuild slice with evidence",
                "files": files, "evidence": "counts+slice_sha256"}
        card_bytes += len(json.dumps(card, separators=(",", ":")).encode())
        cards.append(card)
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = list(pool.map(run_slice, [(root, c) for c in cards]))
    summaries = [r[0] for r in results]
    artifacts = {}
    for _, a in results:
        artifacts.update(a)
    digest = hashlib.sha256()
    for name in sorted(artifacts):
        digest.update(name.encode()); digest.update(artifacts[name].encode())
    summary_bytes = len(json.dumps(summaries, separators=(",", ":")).encode())
    print(json.dumps({
        "path": "muse-proxy", "files_done": len(artifacts),
        "lines": sum(s["lines"] for s in summaries),
        "blank": sum(s["blank"] for s in summaries),
        "comments": sum(s["comments"] for s in summaries),
        "canonical_sha256": digest.hexdigest(),
        "slices": len(cards), "workers": WORKERS,
        "brief_bytes_per_slice": len(BRIEF.encode()),
        "orchestration_payload_bytes": len(BRIEF.encode()) * len(cards) + card_bytes + summary_bytes,
        "card_bytes": card_bytes, "summary_bytes": summary_bytes,
        "body_bytes_total": sum(s["bytes"] for s in surfaces),
    }, separators=(",", ":")))

if __name__ == "__main__":
    main()

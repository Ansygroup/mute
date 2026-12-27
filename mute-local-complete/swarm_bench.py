#!/usr/bin/env python3
"""Before/after Swarm Rebuild measurement on this build's real files.

Scans source/src (Rust + ui.html), infers deps from `mod x;` and
`use crate::engine::x`, posts units to a running Mute's
/api/swarm/bench, prints JSON. Work inside Mute is a declared hash
burn proportional to body size: this measures swarm machinery
(parallel teams + cache) on real file sizes/deps, not compiling.
"""
import json, os, re, sys, urllib.request

root = os.path.dirname(os.path.abspath(__file__))
src = os.path.join(root, 'source', 'src')
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
burn = int(sys.argv[2]) if len(sys.argv) > 2 else 60

files = {}
for dirpath, _, names in os.walk(src):
    for n in sorted(names):
        if n.endswith(('.rs', '.html')):
            p = os.path.join(dirpath, n)
            rel = os.path.relpath(p, src)
            files[rel] = open(p, encoding='utf-8', errors='replace').read()

stems = {}
for rel in files:
    stems.setdefault(os.path.splitext(os.path.basename(rel))[0], []).append(rel)

units = []
for rel, body in sorted(files.items()):
    deps = set()
    for m in re.finditer(r'(?m)^\s*(?:pub\s+)?mod\s+(\w+)\s*;', body):
        for cand in stems.get(m.group(1), []):
            if cand != rel:
                deps.add(cand)
    for m in re.finditer(r'use\s+crate::engine::(\w+)', body):
        for cand in stems.get(m.group(1), []):
            if cand != rel:
                deps.add(cand)
    if 'mod engine;' in body:
        deps.update(r for r in files if r.startswith('engine/'))
    units.append({'id': rel, 'body': body, 'deps': sorted(deps)})

# Break any dependency cycle deterministically (keep DAG): drop deps
# that would point back to an ancestor in sorted order processing.
order, placed, remaining = [], set(), {u['id']: set(u['deps']) for u in units}
while remaining:
    ready = sorted(i for i, d in remaining.items() if d <= placed)
    if not ready:  # cycle: drop smallest id's unplaced deps
        i = sorted(remaining)[0]
        remaining[i] &= placed
        ready = [i]
    for i in ready:
        order.append(i); placed.add(i); del remaining[i]
by_id = {u['id']: u for u in units}
pos = {i: n for n, i in enumerate(order)}
for u in units:
    u['deps'] = [d for d in u['deps'] if pos[d] < pos[u['id']]]

payload = json.dumps({'burn': burn, 'units': units}).encode()
req = urllib.request.Request(f'http://127.0.0.1:{port}/api/swarm/bench',
                             data=payload, headers={'content-type': 'application/json'})
with urllib.request.urlopen(req, timeout=120) as r:
    result = json.loads(r.read())
result['files'] = len(units)
result['deps'] = sum(len(u['deps']) for u in units)
print(json.dumps(result, indent=1))

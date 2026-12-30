#!/usr/bin/env python3
"""Zero looped weight-space expert (original, local only).

Idea tried: hand-set weights encode ONE algorithmic step, then the
same step is looped until a fixed point -- no training data, no
gradient descent. Task: exact shortest-path planning on a grid
(maze / navigation / grid UI), a precise task Zero can use.

State: d[cell] = current estimate of steps-to-goal.
Weights (hand-set, 5 numbers): four neighbour weights w=1 and a
self weight 0, applied as a min-plus layer:
    d' = min(d, 1 + min_neighbour d)   walls = INF, goal pinned 0
Looping that layer propagates exact distances outward from the
goal (this is dynamic programming expressed as weights; we say so
plainly -- it is not a learned/general neural network).
Read-out: greedy descent on d from start gives an optimal path.

Baselines for honest comparison:
  - greedy Manhattan walker (simple baseline, no memory of walls)
  - BFS oracle (ground truth for optimality, not a competitor)
  - random-weight ablation (same loop, random neighbour weights)
"""
import argparse, json, random, sys, time
from collections import deque

INF = 10 ** 9
# The entire "model": four hand-set neighbour weights + goal pin.
WEIGHTS = {"up": 1, "down": 1, "left": 1, "right": 1, "goal_pin": 0}
DIRS = [(-1, 0, "up"), (1, 0, "down"), (0, -1, "left"), (0, 1, "right")]


def parse_grid(text):
    rows = [r.rstrip("\n") for r in text.strip().splitlines() if r.strip()]
    h, w = len(rows), max(len(r) for r in rows)
    walls, start, goal = set(), None, None
    for y, r in enumerate(rows):
        for x, ch in enumerate(r.ljust(w, "#")):
            if ch == "#":
                walls.add((y, x))
            elif ch == "S":
                start = (y, x)
            elif ch == "G":
                goal = (y, x)
    if start is None or goal is None:
        raise ValueError("grid needs S and G")
    return h, w, walls, start, goal


def looped_solve(h, w, walls, start, goal, weights=None):
    """Loop the hand-weighted min-plus layer to a fixed point."""
    weights = weights or WEIGHTS
    d = [[INF] * w for _ in range(h)]
    d[goal[0]][goal[1]] = weights["goal_pin"]
    # Same looped layer, evaluated only on the active frontier
    # (cells next to a cell whose value changed last loop).
    loops = 0
    frontier = {goal}
    for _ in range(h * w + 1):
        if not frontier:
            break
        loops += 1
        cand_cells = set()
        for (y, x) in frontier:
            for dy, dx, _ in DIRS:
                n = (y + dy, x + dx)
                if (0 <= n[0] < h and 0 <= n[1] < w and n not in walls
                        and n != goal):
                    cand_cells.add(n)
        updates = {}
        for (y, x) in cand_cells:
            best = d[y][x]
            for dy, dx, name in DIRS:
                ny, nx = y + dy, x + dx
                if 0 <= ny < h and 0 <= nx < w and (ny, nx) not in walls:
                    cand = d[ny][nx] + weights[name]
                    if cand < best:
                        best = cand
            if best < d[y][x]:
                updates[(y, x)] = best
        frontier = set()
        for (y, x), v in updates.items():
            d[y][x] = v
            frontier.add((y, x))
    if d[start[0]][start[1]] >= INF:
        return None, loops, d
    # Read-out: descend the distance field.
    path, cur, seen = [start], start, {start}
    while cur != goal:
        nxt = None
        for dy, dx, _ in DIRS:
            n = (cur[0] + dy, cur[1] + dx)
            if (0 <= n[0] < h and 0 <= n[1] < w and n not in walls
                    and n not in seen and d[n[0]][n[1]] < d[cur[0]][cur[1]]):
                if nxt is None or d[n[0]][n[1]] < d[nxt[0]][nxt[1]]:
                    nxt = n
        if nxt is None:
            return None, loops, d
        path.append(nxt)
        seen.add(nxt)
        cur = nxt
        if len(path) > h * w + 1:
            return None, loops, d
    return path, loops, d


def greedy_solve(h, w, walls, start, goal):
    """Simple baseline: always step to the neighbour closest to goal
    by Manhattan distance; stuck if none improves. No wall memory."""
    cur, path, seen = start, [start], {start}
    while cur != goal:
        best, best_dist = None, abs(cur[0] - goal[0]) + abs(cur[1] - goal[1])
        for dy, dx, _ in DIRS:
            n = (cur[0] + dy, cur[1] + dx)
            if 0 <= n[0] < h and 0 <= n[1] < w and n not in walls and n not in seen:
                dist = abs(n[0] - goal[0]) + abs(n[1] - goal[1])
                if dist < best_dist:
                    best, best_dist = n, dist
        if best is None:
            return None
        path.append(best)
        seen.add(best)
        cur = best
    return path


def bfs_len(h, w, walls, start, goal):
    q, dist = deque([start]), {start: 0}
    while q:
        cur = q.popleft()
        if cur == goal:
            return dist[cur]
        for dy, dx, _ in DIRS:
            n = (cur[0] + dy, cur[1] + dx)
            if (0 <= n[0] < h and 0 <= n[1] < w and n not in walls
                    and n not in dist):
                dist[n] = dist[cur] + 1
                q.append(n)
    return None


def gen_maze(rng, size, wall_p=0.28):
    while True:
        walls = {(y, x) for y in range(size) for x in range(size)
                 if rng.random() < wall_p}
        start, goal = (0, 0), (size - 1, size - 1)
        walls.discard(start)
        walls.discard(goal)
        if bfs_len(size, size, walls, start, goal) is not None:
            return size, size, walls, start, goal


def bench(n=300, seed=20261229):
    """Unseen test: mazes generated from a seed never used in
    development; only solvable mazes counted (BFS-filtered)."""
    rng = random.Random(seed)
    sizes = [12, 16, 20, 24]
    stats = {"n": 0, "looped_ok": 0, "looped_optimal": 0,
             "greedy_ok": 0, "greedy_optimal": 0, "random_ok": 0,
             "loops_total": 0, "looped_s": 0.0, "greedy_s": 0.0}
    for i in range(n):
        size = sizes[i % len(sizes)]
        h, w, walls, start, goal = gen_maze(rng, size)
        opt = bfs_len(h, w, walls, start, goal)
        stats["n"] += 1
        t0 = time.perf_counter()
        path, loops, _ = looped_solve(h, w, walls, start, goal)
        stats["looped_s"] += time.perf_counter() - t0
        stats["loops_total"] += loops
        if path:
            stats["looped_ok"] += 1
            if len(path) - 1 == opt:
                stats["looped_optimal"] += 1
        t0 = time.perf_counter()
        gpath = greedy_solve(h, w, walls, start, goal)
        stats["greedy_s"] += time.perf_counter() - t0
        if gpath:
            stats["greedy_ok"] += 1
            if len(gpath) - 1 == opt:
                stats["greedy_optimal"] += 1
        rw = {k: rng.uniform(-2, 3) for k in ("up", "down", "left", "right")}
        rw["goal_pin"] = 0
        rpath, _, _ = looped_solve(h, w, walls, start, goal, rw)
        if rpath and len(rpath) - 1 == opt:
            stats["random_ok"] += 1
    n_ = stats["n"]
    return {
        "ok": True, "task": "grid shortest-path (maze/navigation)",
        "unseen_mazes": n_, "sizes": sizes, "wall_p": 0.28,
        "seed": seed, "hand_set_weights": WEIGHTS,
        "trained": False, "training_examples": 0,
        "looped": {"solved": stats["looped_ok"],
                   "optimal": stats["looped_optimal"],
                   "solve_rate": round(stats["looped_ok"] / n_, 4),
                   "avg_loops": round(stats["loops_total"] / n_, 1),
                   "avg_ms": round(1000 * stats["looped_s"] / n_, 3)},
        "greedy_baseline": {"solved": stats["greedy_ok"],
                            "optimal": stats["greedy_optimal"],
                            "solve_rate": round(stats["greedy_ok"] / n_, 4),
                            "avg_ms": round(1000 * stats["greedy_s"] / n_, 3)},
        "random_weight_ablation_optimal": stats["random_ok"],
        "note": "weights encode one dynamic-programming step, looped; "
                "exact for unweighted grids, not a general/learned model",
    }


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("solve")
    s.add_argument("--grid", required=True, help="rows of # . S G, \\n separated")
    b = sub.add_parser("bench")
    b.add_argument("--n", type=int, default=300)
    b.add_argument("--seed", type=int, default=20261229)
    sub.add_parser("status")
    a = ap.parse_args()
    if a.cmd == "status":
        print(json.dumps({"ok": True, "available": True, "local_only": True,
                          "skill": "looped-path",
                          "weights": WEIGHTS, "trained": False}))
    elif a.cmd == "bench":
        print(json.dumps(bench(a.n, a.seed), ensure_ascii=False))
    else:
        h, w, walls, start, goal = parse_grid(a.grid.replace("\\n", "\n"))
        t0 = time.perf_counter()
        path, loops, _ = looped_solve(h, w, walls, start, goal)
        ms = round(1000 * (time.perf_counter() - t0), 3)
        print(json.dumps({
            "ok": path is not None, "loops": loops, "ms": ms,
            "path_len": (len(path) - 1) if path else None,
            "optimal_len_bfs": bfs_len(h, w, walls, start, goal),
            "path": path, "weights": WEIGHTS, "trained": False,
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()

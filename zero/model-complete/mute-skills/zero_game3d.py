#!/usr/bin/env python3
"""Zero game/3D skill (original, stdlib only, local).

One light skill with five parts, all written from scratch here --
no engine code, assets, or formats copied from Godot or any other
project (OBJ/JSON/PNG are open interchange formats):
  scene     scene graph: terrain + placed primitives + materials
            + light + camera, exported as JSON + terrain OBJ +
            a software-shaded PNG preview (no GPU, no people)
  terrain   seeded value-noise fBm heightmap, slope/walkable stats,
            OBJ mesh with computed normals
  materials procedural material definitions (colour/roughness/
            metallic + tileable noise texture PNG, seamless-checked)
  physics   simplified rigid spheres: gravity, terrain ground,
            restitution, friction, sphere-sphere impulses,
            fixed-step semi-implicit Euler
  mesh-opt  mesh optimisation: vertex welding, degenerate removal,
            grid-cluster LOD, 16-bit position quantisation, with
            before/after counts, bytes, and max position error
Inspired by the idea of game tooling only; not a game engine.
"""
import argparse, hashlib, json, math, os, random, struct, time, zlib

def emit(d): print(json.dumps(d, ensure_ascii=False))
def sha(b): return hashlib.sha256(b).hexdigest()

# ---------- deterministic value noise ----------
def _hash2(ix, iy, seed):
    h = (ix * 374761393 + iy * 668265263 + seed * 974634211) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFF) / 65535.0

def _smooth(t): return t * t * (3 - 2 * t)

def noise2(x, y, seed):
    ix, iy = math.floor(x), math.floor(y)
    fx, fy = _smooth(x - ix), _smooth(y - iy)
    a, b = _hash2(ix, iy, seed), _hash2(ix + 1, iy, seed)
    c, d = _hash2(ix, iy + 1, seed), _hash2(ix + 1, iy + 1, seed)
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy

def fbm(x, y, seed, octaves=5):
    v, amp, freq, norm = 0.0, 1.0, 1.0, 0.0
    for o in range(octaves):
        v += amp * noise2(x * freq, y * freq, seed + o * 101)
        norm += amp; amp *= 0.5; freq *= 2.03
    return v / norm

def heightmap(n, seed, scale=4.0, amp=6.0):
    """n x n heights in world units, edges faded toward 0 (island)."""
    h = []
    for j in range(n):
        row = []
        for i in range(n):
            u, v = i / (n - 1), j / (n - 1)
            edge = min(1.0, min(u, 1 - u, v, 1 - v) * 5)
            row.append(round((fbm(u * scale, v * scale, seed) - 0.42) * amp * edge, 4))
        h.append(row)
    return h

def sample_height(h, x, z, world):
    """Bilinear height at world x,z in [0,world]."""
    n = len(h)
    gx = min(max(x / world, 0.0), 1.0) * (n - 1)
    gz = min(max(z / world, 0.0), 1.0) * (n - 1)
    i, j = int(gx), int(gz)
    i2, j2 = min(i + 1, n - 1), min(j + 1, n - 1)
    fx, fz = gx - i, gz - j
    return (h[j][i] * (1 - fx) * (1 - fz) + h[j][i2] * fx * (1 - fz)
            + h[j2][i] * (1 - fx) * fz + h[j2][i2] * fx * fz)

def terrain_mesh(h, world):
    n = len(h); step = world / (n - 1)
    verts, normals = [], []
    for j in range(n):
        for i in range(n):
            verts.append((round(i * step, 4), h[j][i], round(j * step, 4)))
            dx = (h[j][min(i + 1, n - 1)] - h[j][max(i - 1, 0)]) / (2 * step)
            dz = (h[min(j + 1, n - 1)][i] - h[max(j - 1, 0)][i]) / (2 * step)
            inv = 1.0 / math.sqrt(dx * dx + 1 + dz * dz)
            normals.append((round(-dx * inv, 4), round(inv, 4), round(-dz * inv, 4)))
    tris = []
    for j in range(n - 1):
        for i in range(n - 1):
            a = j * n + i; b, c, d = a + 1, a + n, a + n + 1
            tris.append((a, c, b)); tris.append((b, c, d))
    return verts, normals, tris

def write_obj(path, verts, normals, tris, name):
    lines = [f"# Zero game3d original mesh: {name}"]
    lines += [f"v {x} {y} {z}" for x, y, z in verts]
    lines += [f"vn {x} {y} {z}" for x, y, z in normals]
    lines += [f"f {a+1}//{a+1} {b+1}//{b+1} {c+1}//{c+1}" for a, b, c in tris]
    data = ("\n".join(lines) + "\n").encode()
    open(path, "wb").write(data)
    return {"path": path, "bytes": len(data), "sha256": sha(data)}

def write_png(path, w, hgt, rgb):
    """Minimal original PNG encoder (RGB8, filter 0 rows)."""
    raw = b"".join(b"\x00" + rgb[y * w * 3:(y + 1) * w * 3] for y in range(hgt))
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    png = (b"\x89PNG\r\n\x1a\n"
           + chunk(b"IHDR", struct.pack(">IIBBBBB", w, hgt, 8, 2, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(raw, 6))
           + chunk(b"IEND", b""))
    open(path, "wb").write(png)
    return {"path": path, "bytes": len(png), "sha256": sha(png)}

# ---------- materials ----------
MATERIALS = {
    "grass":  {"base": (86, 140, 62),  "roughness": 0.95, "metallic": 0.0, "pattern": "speckle"},
    "sand":   {"base": (214, 186, 130), "roughness": 1.0, "metallic": 0.0, "pattern": "grain"},
    "rock":   {"base": (122, 118, 112), "roughness": 0.9, "metallic": 0.0, "pattern": "cracks"},
    "water":  {"base": (42, 110, 160), "roughness": 0.15, "metallic": 0.0, "pattern": "waves"},
    "wood":   {"base": (146, 102, 62), "roughness": 0.8, "metallic": 0.0, "pattern": "rings"},
    "metal":  {"base": (170, 176, 184), "roughness": 0.35, "metallic": 0.9, "pattern": "brushed"},
    "amber":  {"base": (232, 179, 75), "roughness": 0.4, "metallic": 0.2, "pattern": "glow"},
    "dark":   {"base": (28, 24, 18),   "roughness": 0.85, "metallic": 0.0, "pattern": "matte"},
}

def material_texture(name, size, seed):
    """Tileable by construction: noise sampled on a torus via
    wrapping lattice coordinates, so opposite edges match."""
    m = MATERIALS[name]; base = m["base"]
    period = 8
    def tile_noise(x, y, s):
        # periodic value noise: lattice indices wrap at `period`
        ix, iy = math.floor(x), math.floor(y)
        fx, fy = _smooth(x - ix), _smooth(y - iy)
        def hv(i, j): return _hash2(i % period, j % period, s)
        a, b, c, d = hv(ix, iy), hv(ix + 1, iy), hv(ix, iy + 1), hv(ix + 1, iy + 1)
        return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
    rgb = bytearray(size * size * 3)
    for y in range(size):
        for x in range(size):
            u, v = x / size * period, y / size * period
            n = 0.65 * tile_noise(u, v, seed) + 0.35 * tile_noise(u * 2, v * 2, seed + 7)
            f = 0.78 + 0.44 * n
            o = (y * size + x) * 3
            for k in range(3):
                rgb[o + k] = max(0, min(255, int(base[k] * f)))
    # seamless check: first vs last row/column mean abs difference
    def px(x, y, k): return rgb[(y * size + x) * 3 + k]
    edge = sum(abs(px(0, y, k) - px(size - 1, y, k)) for y in range(size) for k in range(3))
    edge += sum(abs(px(x, 0, k) - px(x, size - 1, k)) for x in range(size) for k in range(3))
    return bytes(rgb), round(edge / (2 * size * 3), 3)

def cmd_materials(a):
    t0 = time.time(); os.makedirs(a.out, exist_ok=True)
    names = [s.strip() for s in a.names.split(",") if s.strip() in MATERIALS] or list(MATERIALS)
    out = []
    for name in names:
        rgb, edge = material_texture(name, a.size, a.seed)
        f = write_png(os.path.join(a.out, f"material-{name}.png"), a.size, a.size, rgb)
        out.append({"name": name, **MATERIALS[name], "texture": f,
                    "seam_edge_mean_abs_diff": edge})
    emit({"ok": True, "skill": "game3d-materials", "materials": out,
          "note": "procedural definitions + tileable noise textures; "
                  "seam diff is edge continuity, 0 = perfect wrap",
          "elapsed_s": round(time.time() - t0, 3)})

# ---------- terrain ----------
def terrain_stats(h, world):
    n = len(h); step = world / (n - 1)
    flat = [v for row in h for v in row]
    slopes = []
    for j in range(n):
        for i in range(n):
            dx = (h[j][min(i + 1, n - 1)] - h[j][max(i - 1, 0)]) / (2 * step)
            dz = (h[min(j + 1, n - 1)][i] - h[max(j - 1, 0)][i]) / (2 * step)
            slopes.append(math.degrees(math.atan(math.hypot(dx, dz))))
    walk = sum(1 for s in slopes if s < 30) / len(slopes)
    return {"height_min": round(min(flat), 3), "height_max": round(max(flat), 3),
            "height_mean": round(sum(flat) / len(flat), 3),
            "slope_mean_deg": round(sum(slopes) / len(slopes), 2),
            "slope_max_deg": round(max(slopes), 2),
            "walkable_under_30deg_pct": round(100 * walk, 1)}

def cmd_terrain(a):
    t0 = time.time(); os.makedirs(a.out, exist_ok=True)
    h = heightmap(a.size, a.seed)
    verts, normals, tris = terrain_mesh(h, a.world)
    obj = write_obj(os.path.join(a.out, "terrain.obj"), verts, normals, tris, "terrain")
    emit({"ok": True, "skill": "game3d-terrain", "seed": a.seed,
          "grid": a.size, "world_units": a.world, "vertices": len(verts),
          "triangles": len(tris), "stats": terrain_stats(h, a.world),
          "obj": obj, "elapsed_s": round(time.time() - t0, 3)})

# ---------- scene ----------
def cmd_scene(a):
    t0 = time.time(); os.makedirs(a.out, exist_ok=True)
    rng = random.Random(a.seed)
    world, n = 40.0, 65
    h = heightmap(n, a.seed)
    verts, normals, tris = terrain_mesh(h, world)
    obj = write_obj(os.path.join(a.out, "scene-terrain.obj"), verts, normals, tris, "scene terrain")
    # placed primitives on walkable ground: rocks, crates, pillars,
    # amber markers. Geometric only, no people/characters.
    kinds = [("rock", "rock"), ("crate", "wood"), ("pillar", "dark"), ("marker", "amber")]
    objects, tries = [], 0
    while len(objects) < a.objects and tries < a.objects * 30:
        tries += 1
        x, z = rng.uniform(3, world - 3), rng.uniform(3, world - 3)
        y = sample_height(h, x, z, world)
        if y < 0.1: continue  # keep out of the water edge
        kind, mat = kinds[len(objects) % len(kinds)]
        scale = round(rng.uniform(0.6, 1.8), 2)
        objects.append({"id": len(objects) + 1, "kind": kind, "material": mat,
                        "position": [round(x, 2), round(y, 2), round(z, 2)],
                        "scale": scale,
                        "rotation_y_deg": round(rng.uniform(0, 360), 1),
                        "physics": {"body": "static", "shape": "sphere",
                                    "radius": round(0.5 * scale, 2)}})
    scene = {"name": a.brief or "Zero 3D scene", "seed": a.seed,
             "units": "metres", "world": [world, world],
             "terrain": {"grid": n, "obj": os.path.basename(obj["path"]),
                         "stats": terrain_stats(h, world)},
             "materials": {k: MATERIALS[k] for k in
                           ("grass", "sand", "rock", "water", "wood", "dark", "amber")},
             "objects": objects,
             "light": {"kind": "directional", "direction": [-0.5, -1, -0.35],
                       "colour": [255, 226, 180], "ambient": 0.35},
             "camera": {"position": [world / 2, 26, -14],
                        "look_at": [world / 2, 0, world / 2], "fov_deg": 55},
             "note": "original scene graph; primitives only, no copied assets"}
    spath = os.path.join(a.out, "scene.json")
    sdata = json.dumps(scene, indent=1).encode(); open(spath, "wb").write(sdata)
    # software preview: hill-shaded heightmap, colour by height/slope
    size = 256; rgb = bytearray(size * size * 3)
    for py in range(size):
        for px in range(size):
            x, z = px / size * world, py / size * world
            y = sample_height(h, x, z, world)
            e = 0.6
            dx = (sample_height(h, x + e, z, world) - y) / e
            dz = (sample_height(h, x, z + e, world) - y) / e
            shade = max(0.35, min(1.15, 0.85 - dx * 0.55 - dz * 0.3))
            base = (MATERIALS["water"]["base"] if y < 0.05 else
                    MATERIALS["sand"]["base"] if y < 0.45 else
                    MATERIALS["grass"]["base"] if y < 2.2 else
                    MATERIALS["rock"]["base"])
            o = (py * size + px) * 3
            for k in range(3):
                rgb[o + k] = max(0, min(255, int(base[k] * shade)))
    for ob in objects:  # amber dots where objects stand
        px = int(ob["position"][0] / world * size); py = int(ob["position"][2] / world * size)
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                if 0 <= px + dx < size and 0 <= py + dy < size:
                    o = ((py + dy) * size + px + dx) * 3
                    rgb[o:o + 3] = bytes((232, 179, 75))
    prev = write_png(os.path.join(a.out, "scene-preview.png"), size, size, bytes(rgb))
    emit({"ok": True, "skill": "game3d-scene", "brief": a.brief, "seed": a.seed,
          "objects_placed": len(objects), "terrain_vertices": len(verts),
          "terrain_triangles": len(tris), "stats": scene["terrain"]["stats"],
          "scene_json": {"path": spath, "bytes": len(sdata), "sha256": sha(sdata)},
          "terrain_obj": obj, "preview_png": prev,
          "note": "top-down hill-shaded preview, not a GPU render",
          "elapsed_s": round(time.time() - t0, 3)})

# ---------- physics ----------
def cmd_physics(a):
    t0 = time.time()
    world = 40.0
    h = heightmap(65, a.seed)
    rng = random.Random(a.seed + 5)
    bodies = []
    for i in range(a.bodies):
        r = rng.uniform(0.25, 0.6)
        bodies.append({"p": [rng.uniform(8, 32), rng.uniform(6, 14), rng.uniform(8, 32)],
                       "v": [rng.uniform(-2, 2), 0.0, rng.uniform(-2, 2)],
                       "r": r, "m": round(4 / 3 * math.pi * r ** 3, 3)})
    dt = 1.0 / 120.0; steps = int(a.seconds / dt)
    g, rest, fric = -9.81, 0.45, 0.82
    bounces = collisions = 0
    def energy():
        return sum(0.5 * b["m"] * sum(c * c for c in b["v"]) - b["m"] * g * b["p"][1]
                   for b in bodies)
    e0 = energy()
    for _ in range(steps):
        for b in bodies:
            b["v"][1] += g * dt
            for k in range(3): b["p"][k] += b["v"][k] * dt
            ground = sample_height(h, b["p"][0], b["p"][2], world) + b["r"]
            if b["p"][1] < ground:
                b["p"][1] = ground
                if b["v"][1] < -0.4: bounces += 1
                b["v"][1] = -b["v"][1] * rest if abs(b["v"][1]) > 0.4 else 0.0
                b["v"][0] *= fric; b["v"][2] *= fric
            for k in (0, 2):  # soft world walls
                if b["p"][k] < b["r"]: b["p"][k] = b["r"]; b["v"][k] = abs(b["v"][k]) * rest
                if b["p"][k] > world - b["r"]:
                    b["p"][k] = world - b["r"]; b["v"][k] = -abs(b["v"][k]) * rest
        for i in range(len(bodies)):  # sphere-sphere impulse, O(n^2) small n
            for j in range(i + 1, len(bodies)):
                A, B = bodies[i], bodies[j]
                d = [B["p"][k] - A["p"][k] for k in range(3)]
                dist = math.sqrt(sum(c * c for c in d)) or 1e-9
                overlap = A["r"] + B["r"] - dist
                if overlap <= 0: continue
                collisions += 1
                nrm = [c / dist for c in d]
                rel = sum((B["v"][k] - A["v"][k]) * nrm[k] for k in range(3))
                if rel < 0:
                    imp = -(1 + rest) * rel / (1 / A["m"] + 1 / B["m"])
                    for k in range(3):
                        A["v"][k] -= imp / A["m"] * nrm[k]
                        B["v"][k] += imp / B["m"] * nrm[k]
                push = overlap / 2
                for k in range(3):
                    A["p"][k] -= nrm[k] * push; B["p"][k] += nrm[k] * push
    speeds = [math.sqrt(sum(c * c for c in b["v"])) for b in bodies]
    resting = sum(1 for s in speeds if s < 0.15)
    below = sum(1 for b in bodies
                if b["p"][1] < sample_height(h, b["p"][0], b["p"][2], world) + b["r"] - 0.02)
    emit({"ok": True, "skill": "game3d-physics", "bodies": a.bodies,
          "seconds_simulated": a.seconds, "steps": steps, "dt": round(dt, 5),
          "ground_bounces": bounces, "sphere_collisions": collisions,
          "resting_at_end": resting, "below_ground_at_end": below,
          "energy_start": round(e0, 2), "energy_end": round(energy(), 2),
          "note": "simplified spheres on terrain; no rotation, joints, "
                  "or continuous collision -- fast bodies can tunnel",
          "elapsed_s": round(time.time() - t0, 3)})

# ---------- mesh optimisation ----------
def icosphere(subdiv, radius=1.0):
    t = (1 + math.sqrt(5)) / 2
    verts = [(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0),
             (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t),
             (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)]
    tris = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11),
            (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
            (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9),
            (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]
    def norm(v):
        ln = math.sqrt(sum(c * c for c in v))
        return tuple(radius * c / ln for c in v)
    verts = [norm(v) for v in verts]
    for _ in range(subdiv):  # naive split: duplicated midpoints on purpose,
        cache, new_tris = {}, []  # so welding has real work to measure
        def mid(a, b):
            key = (min(a, b), max(a, b))
            if key not in cache:
                cache[key] = len(verts)
                verts.append(norm(tuple((verts[a][k] + verts[b][k]) / 2 for k in range(3))))
            return cache[key]
        for a, b, c in tris:
            ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
            new_tris += [(a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)]
        tris = new_tris
    # explode to soup (3 verts per tri, all duplicated) = raw input
    soup_v, soup_t = [], []
    for a, b, c in tris:
        base = len(soup_v)
        soup_v += [verts[a], verts[b], verts[c]]
        soup_t.append((base, base + 1, base + 2))
    return soup_v, soup_t

def weld(verts, tris, tol=1e-5):
    index, out_v, remap = {}, [], []
    for v in verts:
        key = tuple(round(c / tol) for c in v)
        if key not in index:
            index[key] = len(out_v); out_v.append(v)
        remap.append(index[key])
    out_t, seen = [], set()
    for a, b, c in tris:
        t = (remap[a], remap[b], remap[c])
        if len(set(t)) < 3: continue  # degenerate
        key = tuple(sorted(t))
        if key in seen: continue      # duplicate face
        seen.add(key); out_t.append(t)
    return out_v, out_t

def cluster_lod(verts, tris, cell):
    """Grid clustering: verts in one cell collapse to their centroid."""
    cells, remap = {}, []
    for v in verts:
        key = tuple(math.floor(c / cell) for c in v)
        if key not in cells: cells[key] = []
        cells[key].append(v); remap.append(key)
    keys = list(cells)
    kidx = {k: i for i, k in enumerate(keys)}
    out_v = [tuple(sum(v[k] for v in cells[key]) / len(cells[key]) for k in range(3))
             for key in keys]
    out_t, seen = [], set()
    for a, b, c in tris:
        t = (kidx[remap[a]], kidx[remap[b]], kidx[remap[c]])
        if len(set(t)) < 3: continue
        key = tuple(sorted(t))
        if key in seen: continue
        seen.add(key); out_t.append(t)
    max_err = max(math.dist(v, out_v[kidx[remap[i]]]) for i, v in enumerate(verts))
    return out_v, out_t, max_err

def quantize_bytes(verts, tris):
    """16-bit positions + 32-bit indices vs float32 soup bytes."""
    return len(verts) * 3 * 2 + len(tris) * 3 * 4

def cmd_mesh_opt(a):
    t0 = time.time(); os.makedirs(a.out, exist_ok=True)
    soup_v, soup_t = icosphere(a.subdiv)
    raw_bytes = len(soup_v) * 3 * 4  # float32 soup, no indices
    v1, t1 = weld(soup_v, soup_t)
    v2, t2, err = cluster_lod(v1, t1, a.cell)
    normals = []
    for v in v2:
        ln = math.sqrt(sum(c * c for c in v)) or 1
        normals.append(tuple(round(c / ln, 4) for c in v))
    obj = write_obj(os.path.join(a.out, "mesh-lod.obj"),
                    [tuple(round(c, 4) for c in v) for v in v2], normals, t2, "lod sphere")
    emit({"ok": True, "skill": "game3d-mesh-opt", "subdiv": a.subdiv,
          "input_soup": {"vertices": len(soup_v), "triangles": len(soup_t),
                         "float32_bytes": raw_bytes},
          "welded": {"vertices": len(v1), "triangles": len(t1),
                     "quantized_bytes": quantize_bytes(v1, t1)},
          "lod": {"cell": a.cell, "vertices": len(v2), "triangles": len(t2),
                  "quantized_bytes": quantize_bytes(v2, t2),
                  "max_position_error": round(err, 4),
                  "triangle_reduction_pct": round(100 * (1 - len(t2) / len(t1)), 1),
                  "byte_reduction_vs_soup_pct":
                      round(100 * (1 - quantize_bytes(v2, t2) / raw_bytes), 1)},
          "obj": obj,
          "note": "grid clustering is simple LOD, not edge-collapse "
                  "simplification; error is max vertex displacement",
          "elapsed_s": round(time.time() - t0, 3)})

def cmd_bench(a):
    """Run every part once, report measured numbers together."""
    import io, contextlib
    results = {}
    for name, fn, ns in [
        ("scene", cmd_scene, argparse.Namespace(out=a.out, seed=a.seed,
                                                brief="bench island", objects=40)),
        ("terrain", cmd_terrain, argparse.Namespace(out=a.out, seed=a.seed,
                                                    size=129, world=40.0)),
        ("materials", cmd_materials, argparse.Namespace(
            out=a.out, seed=a.seed, size=128, names="grass,sand,rock,water,wood,metal")),
        ("physics", cmd_physics, argparse.Namespace(seed=a.seed, bodies=24, seconds=6.0)),
        ("mesh-opt", cmd_mesh_opt, argparse.Namespace(out=a.out, subdiv=4, cell=0.22)),
    ]:
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf): fn(ns)
        results[name] = json.loads(buf.getvalue())
    emit({"ok": True, "skill": "game3d-bench", "seed": a.seed, "parts": results,
          "total_elapsed_s": round(sum(r["elapsed_s"] for r in results.values()), 3)})

def main():
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("scene"); s.add_argument("--brief", default="")
    s.add_argument("--seed", type=int, default=7); s.add_argument("--objects", type=int, default=40)
    s.add_argument("--out", default=".")
    t = sub.add_parser("terrain"); t.add_argument("--seed", type=int, default=7)
    t.add_argument("--size", type=int, default=129); t.add_argument("--world", type=float, default=40.0)
    t.add_argument("--out", default=".")
    m = sub.add_parser("materials"); m.add_argument("--names", default="")
    m.add_argument("--seed", type=int, default=7); m.add_argument("--size", type=int, default=128)
    m.add_argument("--out", default=".")
    p = sub.add_parser("physics"); p.add_argument("--seed", type=int, default=7)
    p.add_argument("--bodies", type=int, default=24); p.add_argument("--seconds", type=float, default=6.0)
    o = sub.add_parser("mesh-opt"); o.add_argument("--subdiv", type=int, default=4)
    o.add_argument("--cell", type=float, default=0.22); o.add_argument("--out", default=".")
    b = sub.add_parser("bench"); b.add_argument("--seed", type=int, default=7)
    b.add_argument("--out", default=".")
    a = ap.parse_args()
    {"scene": cmd_scene, "terrain": cmd_terrain, "materials": cmd_materials,
     "physics": cmd_physics, "mesh-opt": cmd_mesh_opt, "bench": cmd_bench}[a.cmd](a)

if __name__ == "__main__": main()

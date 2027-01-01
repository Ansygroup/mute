#!/usr/bin/env python3
"""Zero Create 7/7 - original procedural audio/image/motion skill.

Stdlib only. No copied code/assets/text. Synthetic outputs only.
Honesty contract:
  - WAV cue is a voice-LIKE tone sequence, NOT speech, no words.
  - PNG is typography/geometry, no people, not photoreal.
  - Motion is a short GIF + PNG frame sequence, not video generation.
  - MP3 is NOT encoded here (no stdlib encoder); never fake the extension.
"""
from __future__ import annotations
import hashlib, json, math, struct, time, wave, zlib
from pathlib import Path

# ---------------------------------------------------------------- font
# Original 5x7 bitmap glyphs authored for this file (rows top->bottom).
FONT = {
 "A":(".###.","#...#","#...#","#####","#...#","#...#","#...#"),
 "B":("####.","#...#","#...#","####.","#...#","#...#","####."),
 "C":(".####","#....","#....","#....","#....","#....",".####"),
 "D":("###..","#..#.","#...#","#...#","#...#","#..#.","###.."),
 "E":("#####","#....","#....","####.","#....","#....","#####"),
 "F":("#####","#....","#....","####.","#....","#....","#...."),
 "G":(".####","#....","#....","#.###","#...#","#...#",".###."),
 "H":("#...#","#...#","#...#","#####","#...#","#...#","#...#"),
 "I":("#####","..#..","..#..","..#..","..#..","..#..","#####"),
 "J":("..###","...#.","...#.","...#.","...#.","#..#.",".##.."),
 "K":("#...#","#..#.","#.#..","##...","#.#..","#..#.","#...#"),
 "L":("#....","#....","#....","#....","#....","#....","#####"),
 "M":("#...#","##.##","#.#.#","#.#.#","#...#","#...#","#...#"),
 "N":("#...#","##..#","#.#.#","#..##","#...#","#...#","#...#"),
 "O":(".###.","#...#","#...#","#...#","#...#","#...#",".###."),
 "P":("####.","#...#","#...#","####.","#....","#....","#...."),
 "Q":(".###.","#...#","#...#","#...#","#.#.#","#..#.",".##.#"),
 "R":("####.","#...#","#...#","####.","#.#..","#..#.","#...#"),
 "S":(".####","#....","#....",".###.","....#","....#","####."),
 "T":("#####","..#..","..#..","..#..","..#..","..#..","..#.."),
 "U":("#...#","#...#","#...#","#...#","#...#","#...#",".###."),
 "V":("#...#","#...#","#...#","#...#","#...#",".#.#.","..#.."),
 "W":("#...#","#...#","#...#","#.#.#","#.#.#","##.##","#...#"),
 "X":("#...#",".#.#.","..#..","..#..","..#..",".#.#.","#...#"),
 "Y":("#...#","#...#",".#.#.","..#..","..#..","..#..","..#.."),
 "Z":("#####","....#","...#.","..#..",".#...","#....","#####"),
 "0":(".###.","#..##","#.#.#","##..#","#...#","#...#",".###."),
 "1":("..#..",".##..","..#..","..#..","..#..","..#..","#####"),
 "2":(".###.","#...#","....#","...#.","..#..",".#...","#####"),
 "3":("####.","....#","....#",".###.","....#","....#","####."),
 "4":("...#.","..##.",".#.#.","#..#.","#####","...#.","...#."),
 "5":("#####","#....","####.","....#","....#","#...#",".###."),
 "6":(".###.","#....","#....","####.","#...#","#...#",".###."),
 "7":("#####","....#","...#.","..#..","..#..","..#..","..#.."),
 "8":(".###.","#...#","#...#",".###.","#...#","#...#",".###."),
 "9":(".###.","#...#","#...#",".####","....#","....#",".###."),
 " ":(".....",)*7, "-":(".....",".....",".....","#####",".....",".....","....."),
 ".":(".....",".....",".....",".....",".....",".##..",".##.."),
 ":":(".....",".##..",".##..",".....",".##..",".##..","....."),
 "/":("....#","....#","...#.","..#..",".#...","#....","#...."),
}
def text_width(s, scale): return len(s) * 6 * scale - scale if s else 0

# ---------------------------------------------------------------- canvas
class Canvas:
    def __init__(self, w, h, bg=(10,12,18)):
        self.w, self.h = w, h
        self.px = bytearray(bytes(bg) * (w*h))
    def set(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
            i = (y*self.w+x)*3; self.px[i:i+3] = bytes(c)
    def rect(self, x, y, w, h, c):
        for yy in range(max(0,y), min(self.h,y+h)):
            base = yy*self.w*3
            for xx in range(max(0,x), min(self.w,x+w)):
                i = base+xx*3; self.px[i:i+3] = bytes(c)
    def disc(self, cx, cy, r, c, ring=False):
        for yy in range(cy-r, cy+r+1):
            for xx in range(cx-r, cx+r+1):
                d2 = (xx-cx)**2 + (yy-cy)**2
                if d2 <= r*r and (not ring or d2 >= (r-3)**2):
                    self.set(xx, yy, c)
    def line(self, x0, y0, x1, y1, c, thick=2):
        steps = max(abs(x1-x0), abs(y1-y0), 1)
        for s in range(steps+1):
            x = round(x0+(x1-x0)*s/steps); y = round(y0+(y1-y0)*s/steps)
            self.rect(x-thick//2, y-thick//2, thick, thick, c)
    def text(self, x, y, s, c, scale=4):
        cx = x
        for ch in s.upper():
            glyph = FONT.get(ch, FONT[" "])
            for ry, row in enumerate(glyph):
                for rx, bit in enumerate(row):
                    if bit == "#":
                        self.rect(cx+rx*scale, y+ry*scale, scale, scale, c)
            cx += 6*scale
        return cx

def _chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag+data) & 0xffffffff)

def write_png(path, canvas):
    w, h = canvas.w, canvas.h
    raw = bytearray()
    stride = w*3
    for y in range(h):
        raw.append(0)  # filter: none
        raw += canvas.px[y*stride:(y+1)*stride]
    png = (b"\x89PNG\r\n\x1a\n"
           + _chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
           + _chunk(b"IDAT", zlib.compress(bytes(raw), 9))
           + _chunk(b"IEND", b""))
    Path(path).write_bytes(png)
    return len(png)

# ---------------------------------------------------------------- image
def render_poster(path, title="ZERO", subtitle="MEDIA CREATE", w=960, h=540):
    cv = Canvas(w, h, (10,12,18))
    # vertical gradient bands + geometry (no people, no photo claim)
    for y in range(h):
        t = y/h
        cv.rect(0, y, w, 1, (int(10+18*t), int(12+10*t), int(18+34*t)))
    amber, cyan, white, dim = (255,176,66), (84,214,255), (245,247,250), (150,162,180)
    cv.disc(w-210, 150, 105, amber, ring=True)
    cv.disc(w-210, 150, 62, cyan, ring=True)
    cv.disc(w-210, 150, 10, white)
    for i in range(9):  # dashed route
        x = 70 + i*86; y = h-110 - int(46*math.sin(i/8*math.pi))
        cv.rect(x, y, 42, 5, amber if i % 2 == 0 else cyan)
    cv.rect(64, 64, 64, 6, amber)
    scale = 16
    cv.text(64, 110, title, white, scale)
    cv.text(68, 110+7*scale+34, subtitle, cyan, 6)
    cv.text(68, h-72, "TYPOGRAPHY GEOMETRY NO PEOPLE", dim, 3)
    return write_png(path, cv)

# ---------------------------------------------------------------- audio
def synth_wav(path, rate=22050):
    """Voice-like tone sequence: fundamental + formant-ish harmonics with
    vibrato and syllable envelopes. It carries NO words - not speech."""
    notes = [(196.0,.34),(247.0,.30),(294.0,.34),(247.0,.26),(330.0,.42),(294.0,.30),(392.0,.55)]
    gap = 0.06
    frames = bytearray(); peak = 0.0; sumsq = 0.0; n = 0
    for freq, dur in notes:
        total = int(rate*dur)
        for i in range(total):
            t = i/rate; ph = i/total
            env = min(1.0, ph*8) * min(1.0, (1-ph)*6)  # attack/release
            vib = 1.0 + 0.006*math.sin(2*math.pi*5.2*t)
            f = freq*vib
            v = (0.62*math.sin(2*math.pi*f*t)
                 + 0.24*math.sin(2*math.pi*2*f*t+0.4)
                 + 0.10*math.sin(2*math.pi*3*f*t+0.9)
                 + 0.05*math.sin(2*math.pi*4.7*f*t)) * env
            v = max(-0.92, min(0.92, v*0.72))
            peak = max(peak, abs(v)); sumsq += v*v; n += 1
            frames += struct.pack("<h", int(v*32767))
        frames += b"\x00\x00" * int(rate*gap); n += int(rate*gap)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(rate)
        wf.writeframes(bytes(frames))
    return {"rate": rate, "samples": n, "duration_s": round(n/rate,3),
            "peak": round(peak,4), "rms": round(math.sqrt(sumsq/max(n,1)),4),
            "label": "voice-like tone sequence - NOT speech, no words"}

# ---------------------------------------------------------------- motion
PALETTE = [(10,12,18),(255,176,66),(84,214,255),(245,247,250),(150,162,180),
           (28,34,52),(255,110,80),(120,255,170)] + [(0,0,0)]*248

_BASE_CACHE = {}
def motion_indexed(w, h, t):
    """t in [0,1). Indexed pixels: orbiting dot on a ring + progress bar."""
    cx, cy, r = w//2, h//2-8, min(w,h)//3
    if (w, h) not in _BASE_CACHE:
        base = bytearray(w*h)
        for y in range(h):
            for x in range(w):
                if abs(math.hypot(x-cx, y-cy)-r) < 2.5: base[y*w+x] = 5
        _BASE_CACHE[(w, h)] = base
    px = bytearray(_BASE_CACHE[(w, h)])
    ang = 2*math.pi*t - math.pi/2
    ox, oy = int(cx+r*math.cos(ang)), int(cy+r*math.sin(ang))
    for y in range(oy-9, oy+10):
        for x in range(ox-9, ox+10):
            if 0 <= x < w and 0 <= y < h and (x-ox)**2+(y-oy)**2 <= 81:
                px[y*w+x] = 1
    for y in range(cy-5, cy+6):
        for x in range(cx-5, cx+6):
            if (x-cx)**2+(y-cy)**2 <= 25: px[y*w+x] = 2
    bar_w = int((w-40)*t)
    for y in range(h-22, h-14):
        for x in range(20, 20+bar_w): px[y*w+x] = 7
        for x in range(20+bar_w, w-20): px[y*w+x] = 5
    return px

def _gif_lzw(indices, min_code=8):
    out = bytearray(); cur = 0; cur_bits = 0
    def emit(code, size):
        nonlocal cur, cur_bits
        cur |= code << cur_bits; cur_bits += size
        while cur_bits >= 8:
            out.append(cur & 0xff); cur >>= 8; cur_bits -= 8
    clear, eoi = 1 << min_code, (1 << min_code) + 1
    table = {}; nxt = eoi + 1; size = min_code + 1
    emit(clear, size)
    buf = indices[0]  # code for current string; key = buf<<8 | next pixel
    for px in indices[1:]:
        key = (buf << 8) | px
        hit = table.get(key)
        if hit is not None:
            buf = hit; continue
        emit(buf, size)
        if nxt < 4096:
            table[key] = nxt; nxt += 1
            if nxt > (1 << size) and size < 12: size += 1
        else:
            emit(clear, size); table = {}; nxt = eoi + 1; size = min_code + 1
        buf = px
    emit(buf, size); emit(eoi, size)
    if cur_bits: out.append(cur & 0xff)
    return bytes(out)

def write_gif(path, w=320, h=180, frames=12, delay_cs=9):
    data = bytearray(b"GIF89a")
    data += struct.pack("<HHBBB", w, h, 0xF7, 0, 0)  # 256-colour GCT
    for r, g, b in PALETTE: data += bytes((r, g, b))
    data += b"\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00"  # loop forever
    for i in range(frames):
        data += b"\x21\xf9\x04\x00" + struct.pack("<H", delay_cs) + b"\x00\x00"
        data += b"\x2c" + struct.pack("<HHHHB", 0, 0, w, h, 0)
        comp = _gif_lzw(motion_indexed(w, h, i/frames))
        data.append(8)
        for j in range(0, len(comp), 255):
            blk = comp[j:j+255]; data.append(len(blk)); data += blk
        data.append(0)
    data.append(0x3b)
    Path(path).write_bytes(bytes(data))
    return len(data)

def render_frames(dirpath, frames=12, w=480, h=270):
    dirpath = Path(dirpath); dirpath.mkdir(parents=True, exist_ok=True)
    paths = []
    for i in range(frames):
        t = i/frames
        cv = Canvas(w, h, (10,12,18))
        cx, cy, r = w//2, h//2-10, 82
        cv.disc(cx, cy, r, (28,34,52), ring=True)
        ang = 2*math.pi*t - math.pi/2
        cv.disc(int(cx+r*math.cos(ang)), int(cy+r*math.sin(ang)), 14, (255,176,66))
        cv.disc(cx, cy, 8, (84,214,255))
        cv.rect(30, h-34, w-60, 8, (28,34,52))
        cv.rect(30, h-34, int((w-60)*t), 8, (120,255,170))
        cv.text(30, 26, "ZERO MOTION", (245,247,250), 4)
        p = dirpath / f"frame_{i:03d}.png"; write_png(p, cv); paths.append(p)
    return paths

# ---------------------------------------------------------------- validators
def check_png(path):
    d = Path(path).read_bytes(); ok = d[:8] == b"\x89PNG\r\n\x1a\n"
    pos, idat, wh, crc_ok = 8, bytearray(), None, True
    while ok and pos+8 <= len(d):
        ln = struct.unpack(">I", d[pos:pos+4])[0]; tag = d[pos+4:pos+8]
        body = d[pos+8:pos+8+ln]; crc = struct.unpack(">I", d[pos+8+ln:pos+12+ln])[0]
        crc_ok &= (zlib.crc32(tag+body) & 0xffffffff) == crc
        if tag == b"IHDR": wh = struct.unpack(">II", body[:8])
        if tag == b"IDAT": idat += body
        pos += 12+ln
        if tag == b"IEND": break
    raw = zlib.decompress(bytes(idat)) if idat else b""
    expect = wh[1]*(1+wh[0]*3) if wh else -1
    return {"sig": ok, "crc": crc_ok, "size": wh, "idat_decodes": len(raw) == expect,
            "pass": bool(ok and crc_ok and len(raw) == expect)}

def check_wav(path):
    with wave.open(str(path), "rb") as wf:
        info = {"channels": wf.getnchannels(), "sampwidth": wf.getsampwidth(),
                "rate": wf.getframerate(), "frames": wf.getnframes()}
        raw = wf.readframes(info["frames"])
    info["duration_s"] = round(info["frames"]/info["rate"], 3)
    info["pass"] = (info["channels"] == 1 and info["sampwidth"] == 2
                    and len(raw) == info["frames"]*2 and info["frames"] > 0)
    return info

def check_gif(path):
    d = Path(path).read_bytes(); ok = d[:6] == b"GIF89a"; pos = 13
    if d[10] & 0x80: pos += 3 * (2 ** ((d[10] & 0x07) + 1))
    frames = 0
    def subblocks(p):
        while d[p] != 0: p += 1 + d[p]
        return p+1
    while pos < len(d):
        b = d[pos]
        if b == 0x3b: pos += 1; break
        if b == 0x21: pos = subblocks(pos+2)
        elif b == 0x2c:
            frames += 1; packed = d[pos+9]; pos += 10
            if packed & 0x80: pos += 3 * (2 ** ((packed & 0x07) + 1))
            pos = subblocks(pos+1)
        else: ok = False; break
    return {"header": d[:6].decode("ascii","replace"), "frames": frames,
            "trailer_at_eof": pos == len(d), "pass": bool(ok and frames > 0 and pos == len(d))}

def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

# ---------------------------------------------------------------- build
def build(root):
    root = Path(root); out = root/"outputs"; (out/"motion").mkdir(parents=True, exist_ok=True)
    results = {}
    def timed(name, fn):
        t0 = time.perf_counter(); r = fn(); dt = time.perf_counter()-t0
        results[name] = {"seconds": round(dt,4), "detail": r}; return r
    timed("wav", lambda: synth_wav(out/"zero_cue.wav"))
    (out/"zero_cue.label.txt").write_text(
        "zero_cue.wav: voice-like tone sequence, NOT speech, contains no words.\n"
        "Procedural harmonics + envelopes. Do not present as a voice or TTS.\n")
    timed("png", lambda: {"bytes": render_poster(out/"zero_media.png")})
    timed("frames", lambda: {"count": len(render_frames(out/"motion"))})
    timed("gif", lambda: {"bytes": write_gif(out/"zero_motion.gif")})
    # MP3 honesty: stdlib has no MP3 encoder; refuse to mislabel WAV bytes.
    (out/"mp3_status.txt").write_text(
        "MP3: NOT ENCODED. Python stdlib has no MP3 encoder, so no .mp3 file "
        "was produced and no WAV bytes were renamed. Route MP3 requests to a "
        "real encoder (e.g. ffmpeg/LAME) outside this skill and label its output.\n")
    results["mp3"] = {"seconds": 0.0, "detail": {"status": "not_encoded",
                       "reason": "no stdlib MP3 encoder; honesty over fake extension"}}
    checks = {}
    checks["wav"] = check_wav(out/"zero_cue.wav")
    checks["png"] = check_png(out/"zero_media.png")
    checks["gif"] = check_gif(out/"zero_motion.gif")
    frame_files = sorted((out/"motion").glob("frame_*.png"))
    frame_checks = [check_png(p)["pass"] for p in frame_files]
    checks["frames"] = {"count": len(frame_files), "all_png_valid": all(frame_checks),
                        "pass": len(frame_files) == 12 and all(frame_checks)}
    checks["mp3_honesty"] = {"fake_mp3_absent": not list(out.glob("*.mp3")),
                             "status_file": (out/"mp3_status.txt").exists()}
    checks["mp3_honesty"]["pass"] = all(checks["mp3_honesty"].values())
    checks["labels"] = {"wav_label": "NOT speech" in (out/"zero_cue.label.txt").read_text(),
                        "pass": "NOT speech" in (out/"zero_cue.label.txt").read_text()}
    passed = sum(1 for v in checks.values() if v.get("pass"))
    files = {}
    for p in sorted(out.rglob("*")):
        if p.is_file():
            files[str(p.relative_to(root))] = {"bytes": p.stat().st_size, "sha256": sha256(p)}
    manifest = {"piece": "7/7 zero-create procedural audio/image/motion",
                "synthetic_only": True, "stdlib_only": True,
                "timings": results, "checks": checks,
                "checks_passed": f"{passed}/{len(checks)}", "files": files}
    (out/"manifest.json").write_text(json.dumps(manifest, indent=2))
    manifest["files"]["outputs/manifest.json"] = {
        "bytes": (out/"manifest.json").stat().st_size, "sha256": sha256(out/"manifest.json")}
    return manifest

if __name__ == "__main__":
    m = build(Path(__file__).parent)
    print(json.dumps({k: m[k] for k in ("timings","checks","checks_passed")}, indent=2))
    for k, v in m["files"].items(): print(k, v["bytes"], v["sha256"])

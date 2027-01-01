#!/usr/bin/env python3
"""Zero live AV shell v2: original, stdlib only, synthetic frames.
Fixes Instinct critique: VAD labels independent of threshold (ground-truth
speech/noise generated first, energies drawn near threshold, false
accept/reject reported); camera gate is perceptual (downsampled mean-abs
diff on pixels), not SHA byte compare. No real mic/camera/ASR."""
import random, statistics, time

class VAD:
    def __init__(self, thresh=0.02, hangover=2, alpha=0.5):
        self.thresh, self.hangover, self.alpha = thresh, hangover, alpha
        self.left, self.on, self.ema = 0, False, 0.0
    def frame(self, energy):
        self.ema = self.alpha * energy + (1 - self.alpha) * self.ema
        if self.ema >= self.thresh:
            self.on, self.left = True, self.hangover
        elif self.left > 0:
            self.left -= 1
        else:
            self.on = False
        return self.on

class Dictation:
    def __init__(self): self.words, self.partials = [], []
    def feed(self, word):
        self.words.append(word); p = " ".join(self.words); self.partials.append(p); return p
    def final(self): return " ".join(self.words)

def perceptual_sig(pixels, side=8):
    """Downsample square frame to side x side block means (perceptual)."""
    n = int(len(pixels) ** 0.5)
    if n * n != len(pixels) or n < side: return list(pixels)
    block = n // side
    return [sum(pixels[(by*block+dy)*n + bx*block+dx]
                for dy in range(block) for dx in range(block)) / (block*block)
            for by in range(side) for bx in range(side)]

class CameraGate:
    """Look only when perceptual change is enough: mean-abs diff of
    downsampled block means, normalised 0..1. Small noise/compression
    jitter stays below threshold; real scene change exceeds it."""
    def __init__(self, min_change=0.02): self.prev, self.min_change, self.looks = None, min_change, 0
    def frame(self, pixels):
        sig = perceptual_sig(pixels)
        if self.prev is None:
            self.prev, self.looks = sig, self.looks + 1
            return True, 1.0
        diff = sum(abs(a-b) for a, b in zip(sig, self.prev)) / (255 * len(sig))
        if diff >= self.min_change:
            self.prev, self.looks = sig, self.looks + 1
            return True, diff
        return False, diff

class LiveAV:
    def __init__(self):
        self.vad, self.dictation, self.camera = VAD(), Dictation(), CameraGate()
        self.events, self.interrupted = [], False
    def audio(self, energy, word=None):
        speaking = self.vad.frame(energy)
        if speaking and word: self.events.append(("partial", self.dictation.feed(word)))
        return speaking
    def video(self, pixels):
        look, diff = self.camera.frame(pixels)
        if look: self.events.append(("look", round(diff, 4)))
        return look
    def interrupt(self):
        self.interrupted = True
        self.events.append(("interrupt", self.dictation.final()))
        return self.dictation.final()

def vad_dataset(seed=20261229, frames=4000):
    rng = random.Random(seed)
    labels, energies = [], []
    while len(labels) < frames:
        speech = rng.random() < 0.45
        run = rng.randint(5, 40)
        for _ in range(run):
            labels.append(speech)
            e = rng.gauss(0.05, 0.025) if speech else rng.gauss(0.008, 0.007)
            energies.append(max(0.0, e))
    return labels[:frames], energies[:frames]

def vad_bench(seed=20261229, frames=4000, thresh=0.02):
    """Independent labels: ground truth speech segments chosen first;
    energies drawn from overlapping distributions centred near threshold,
    so false accepts/rejects are real, not tautological."""
    labels, energies = vad_dataset(seed, frames)
    vad = VAD(thresh=thresh); tp = fp = fn = tn = 0
    for e, want in zip(energies, labels):
        got = vad.frame(e)
        if got and want: tp += 1
        elif got and not want: fp += 1
        elif not got and want: fn += 1
        else: tn += 1
    near = sum(1 for e in energies if 0.01 <= e <= 0.04)
    return {"frames": frames, "near_threshold_frames": near,
            "tp": tp, "fp_false_accept": fp, "fn_false_reject": fn, "tn": tn,
            "false_accept_rate": round(fp / max(1, fp + tn), 4),
            "false_reject_rate": round(fn / max(1, fn + tp), 4),
            "accuracy": round((tp + tn) / frames, 4)}

def vad_sweep(seed=99):
    """Threshold sweep on held-out seed only (tuning seed was 20261229)."""
    out = []
    for t in [0.01, 0.015, 0.02, 0.025, 0.03, 0.04, 0.05, 0.06]:
        r = vad_bench(seed=seed, thresh=t)
        out.append({"thresh": t, "accuracy": r["accuracy"],
                    "false_accept_rate": r["false_accept_rate"],
                    "false_reject_rate": r["false_reject_rate"]})
    return out

def silence_cost(seed=99, seconds=60, fps=50, thresh=0.02):
    """Cost in pure silence/noise: activations (off->on) per second and
    active fraction, at 20ms frames. Noise energies from same distribution
    as bench noise; no speech labels involved."""
    rng = random.Random(seed + 777)
    vad = VAD(thresh=thresh); prev = False; acts = 0; active = 0
    n = seconds * fps
    for _ in range(n):
        got = vad.frame(max(0.0, rng.gauss(0.008, 0.007)))
        if got and not prev: acts += 1
        active += got; prev = got
    return {"seconds": seconds, "fps": fps, "thresh": thresh,
            "activations": acts, "activations_per_sec": round(acts / seconds, 3),
            "active_fraction": round(active / n, 4)}

def camera_bench(seed=7):
    rng = random.Random(seed)
    gate = CameraGate()
    base = [100 + (i % 16) for i in range(64*64)]
    looks_static = sum(gate.frame([min(255, max(0, p + rng.randint(-3, 3))) for p in base])[0]
                       for _ in range(100))  # sensor noise only
    changed = [200]* (64*64)
    look_change, diff_change = gate.frame(changed)
    gradual_looks = 0
    for step in range(1, 21):  # slow fade 200 -> 100
        v = 200 - step * 5
        gradual_looks += gate.frame([v]*(64*64))[0]
    return {"static_noise_looks_of_100": looks_static, "scene_change_look": look_change,
            "scene_change_diff": round(diff_change, 4), "gradual_fade_looks_of_20": gradual_looks}

def bench():
    av, words = LiveAV(), "افتح ملف زيرو الان".split()
    t0 = time.perf_counter()
    for w in words: av.audio(0.2, w)
    partial_ms = (time.perf_counter() - t0) * 1000
    av3 = LiveAV(); av3.audio(0.2, "stop"); final = av3.interrupt()
    av4, t0 = LiveAV(), time.perf_counter()
    for i in range(20000):
        av4.audio(0.2 if i % 2 else 0.001); av4.video([i % 256]*4096)
    eps = 40000 / (time.perf_counter() - t0)
    return {"headline_heldout_seed99": vad_bench(seed=99),
            "vad_threshold_sweep_heldout": vad_sweep(),
            "silence_cost_heldout": [silence_cost(thresh=t) for t in (0.01, 0.02, 0.03, 0.04)],
            "vad_tuning_seed": vad_bench(), "camera_perceptual": camera_bench(),
            "dictation_partials": len(av.dictation.partials), "dictation_final": av.dictation.final(),
            "partial_ms": round(partial_ms, 3), "interrupt_final": final,
            "events_per_sec": round(eps), "synthetic": True}

if __name__ == "__main__":
    import json; print(json.dumps(bench(), ensure_ascii=False, indent=2))

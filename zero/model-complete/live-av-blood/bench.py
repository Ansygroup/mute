#!/usr/bin/env python3
"""Synthetic bench: Python AV vs Blood resident AV lane. Original, stdlib.

Correctness (shadow): same synthetic streams through (a) current Python
zero_live_av / blood_live_transport, (b) Blood lane via av_shell,
(c) Python fallback. VAD energies quantized to milli and camera frames
reduced to the 8x8 sig the shell would send; that quantization is part of
the port and any disagreement is reported, not hidden.

Speed: per-event latency (request/response, the live path) and pipelined
throughput (batch drain) for Blood vs in-process Python fallback, plus
the frame budgets they must fit (audio 20ms, video 33ms).
No mic/camera/network/ASR/TTS/WebRTC/battery measured.
"""
import json
import os
import random
import statistics
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.expanduser("~/workspace/zero-live-av"))
sys.path.insert(0, os.path.expanduser("~/workspace/zero-blood-live"))
from av_shell import LiveAVShell, FallbackAV, DEFAULT_BINARY  # noqa: E402
from zero_live_av import VAD, CameraGate, perceptual_sig, vad_dataset  # noqa: E402
from blood_live_transport import packetize, JitterBuffer  # noqa: E402


def correctness():
    shell = LiveAVShell()
    shell.set_consent("audio", True)
    shell.set_consent("frame", True)
    out = {}
    # consent gate: fresh shell refuses before any Blood contact
    fresh = LiveAVShell()
    out["consent_off_blocks"] = (
        fresh.event({"kind": "audio", "energy_milli": 200})["blocked"] == "no_consent"
        and fresh.event({"kind": "frame", "sig": [0] * 64})["blocked"] == "no_consent")
    # VAD shadow on held-out seed 99 energies
    labels, energies = vad_dataset(seed=99, frames=4000)
    vad = VAD()
    agree = blood_speaking = py_speaking = 0
    for e in energies:
        want = vad.frame(e)
        got = shell.event({"kind": "audio", "energy_milli": round(e * 1000)})
        agree += (bool(got["speaking"]) == want)
        blood_speaking += got["speaking"]
        py_speaking += want
    out["vad_frames"] = len(energies)
    out["vad_agree"] = agree
    out["vad_agree_frac"] = round(agree / len(energies), 4)
    out["vad_speaking_blood_vs_python"] = [blood_speaking, py_speaking]
    # Camera shadow: synthetic 64x64 frames -> 8x8 sig (rounded ints)
    shell.event({"kind": "reset"})
    gate = CameraGate()
    rng = random.Random(7)
    base = [100 + (i % 16) for i in range(64 * 64)]
    frames = [[min(255, max(0, p + rng.randint(-3, 3))) for p in base]
              for _ in range(100)]
    frames.append([200] * 4096)
    frames += [[200 - s * 5] * 4096 for s in range(1, 21)]
    agree = blood_looks = py_looks = 0
    for f in frames:
        want, _ = gate.frame(f)
        sig = [round(x) for x in perceptual_sig(f)]
        got = shell.event({"kind": "frame", "sig": sig})
        agree += (bool(got["look"]) == want)
        blood_looks += got["look"]
        py_looks += want
    out["camera_frames"] = len(frames)
    out["camera_agree"] = agree
    out["camera_looks_blood_vs_python"] = [blood_looks, py_looks]
    # Jitter shadow: same loss/reorder stream as blood_live_transport seed 7
    shell.event({"kind": "reset"})
    audio = [bytes([i % 251]) * 160 for i in range(500)]
    video = [bytes([i % 251]) * 8000 for i in range(150)]
    a = packetize("audio", audio)
    pkts = a + packetize("video", video, seq_start=len(a))
    rng = random.Random(7)
    delivered = [p for p in pkts if rng.random() >= 0.02]
    for i in range(len(delivered) - 1):
        if rng.random() < 0.05:
            delivered[i], delivered[i + 1] = delivered[i + 1], delivered[i]
    jb = JitterBuffer()
    for p in delivered:
        jb.push(p)
    last = None
    for p in delivered:
        last = shell.event({"kind": "packet", "seq": p.seq})
    out["jitter_sent"] = len(pkts)
    out["jitter_delivered"] = len(delivered)
    out["jitter_python_played_lost"] = [jb.played, jb.lost]
    out["jitter_blood_played_lost"] = [last["played_total"], last["lost_total"]]
    shell.close()
    return out


def speed(events=20000):
    # Mixed live stream: 50 audio/s + 30 frame/s + packets, scaled to events
    rng = random.Random(1)
    stream = []
    seq = 0
    for i in range(events):
        r = i % 10
        if r < 5:
            stream.append({"kind": "audio", "energy_milli": rng.choice([1, 8, 30, 200])})
        elif r < 8:
            stream.append({"kind": "frame",
                           "sig": [rng.randint(90, 110)] * 64})
        else:
            stream.append({"kind": "packet", "seq": seq})
            seq += 1
    # Python fallback in-process
    fb = FallbackAV()
    t0 = time.perf_counter()
    for e in stream:
        fb.event({"id": "x", **e})
    py_s = time.perf_counter() - t0
    # Blood request/response through the shell (the live path)
    shell = LiveAVShell()
    shell.set_consent("audio", True)
    shell.set_consent("frame", True)
    lat = []
    t0 = time.perf_counter()
    for e in stream:
        s = time.perf_counter()
        shell.event(e)
        lat.append((time.perf_counter() - s) * 1e6)
    blood_rr_s = time.perf_counter() - t0
    shell.close()
    # Blood pipelined (write all, read all): throughput ceiling of the lane
    lines = [json.dumps({"v": 1, "id": str(i), "energy_milli": 0,
                         "sig": [], "seq": 0, **e}) for i, e in enumerate(stream)]
    proc = subprocess.Popen([DEFAULT_BINARY], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, text=True, env={})
    import threading
    t0 = time.perf_counter()
    writer = threading.Thread(
        target=lambda: (proc.stdin.write("\n".join(lines) + "\n"),
                        proc.stdin.flush()), daemon=True)
    writer.start()          # concurrent: pipes fill both ways at 20k lines
    for _ in lines:
        proc.stdout.readline()
    writer.join()
    blood_pipe_s = time.perf_counter() - t0
    proc.stdin.write(json.dumps({"v": 1, "id": "x", "kind": "shutdown"}) + "\n")
    proc.stdin.flush()
    proc.wait()
    lat.sort()
    return {
        "events": events,
        "mix": "50% audio, 30% frame(sig64), 20% packet",
        "python_fallback_events_per_sec": round(events / py_s),
        "python_fallback_us_per_event": round(py_s / events * 1e6, 2),
        "blood_request_response_events_per_sec": round(events / blood_rr_s),
        "blood_rr_us_median": round(statistics.median(lat), 2),
        "blood_rr_us_p95": round(lat[int(len(lat) * 0.95)], 2),
        "blood_pipelined_events_per_sec": round(events / blood_pipe_s),
        "budgets_us": {"audio_frame_20ms": 20000, "video_frame_33ms": 33333},
        "note": "IPC+JSON dominates Blood rr latency; compute is trivial. "
                "Win is removing Python pixel loops + GIL jitter from the "
                "capture thread, not raw decision speed.",
    }


if __name__ == "__main__":
    result = {"synthetic": True, "correctness": correctness(), "speed": speed(),
              "limits": "no mic/camera/network/ASR/TTS/WebRTC/crypto/battery; "
                        "sig/energy computed by shell stand-ins"}
    print(json.dumps(result, indent=2))
    with open(os.path.join(HERE, "bench.json"), "w") as f:
        json.dump(result, f, indent=2)

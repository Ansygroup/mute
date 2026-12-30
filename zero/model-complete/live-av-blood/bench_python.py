#!/usr/bin/env python3
"""Measured Python bottleneck breakdown for current live-AV (synthetic)."""
import sys, time, statistics, json, random, os
sys.path.insert(0, os.path.expanduser('~/workspace/zero-live-av'))
sys.path.insert(0, os.path.expanduser('~/workspace/zero-blood-live'))
from zero_live_av import VAD, CameraGate, perceptual_sig, Dictation, LiveAV
from blood_live_transport import packetize, JitterBuffer

def bench(name, fn, n, reps=5):
    ts=[]
    for _ in range(reps):
        t0=time.perf_counter(); fn(n); ts.append((time.perf_counter()-t0)/n*1e6)
    return {"op":name,"n":n,"us_median":round(statistics.median(ts),2),
            "ops_per_sec_median":round(1e6/statistics.median(ts))}

out=[]
def vad(n):
    v=VAD()
    for i in range(n): v.frame(0.2 if i%2 else 0.001)
out.append(bench("vad_scalar_energy_only",vad,100000))
pcm=[random.randint(-8000,8000) for _ in range(320)]  # 20ms @16kHz
def energy(n):
    for _ in range(n):
        s=0
        for x in pcm: s+=x*x
        e=(s/320)**0.5/32768
out.append(bench("pcm_rms_energy_320samples_py_loop_NOT_in_current_code",energy,5000))
for side,reps_n in ((64,1000),(160,200),(320,50),(640,10)):
    frame=[i%256 for i in range(side*side)]
    out.append(bench(f"perceptual_sig_{side}x{side}_to_8x8",lambda n,f=frame:[perceptual_sig(f) for _ in range(n)],reps_n))
def dic(n):
    for _ in range(n):
        d=Dictation()
        for i in range(50): d.feed("word")
out.append(bench("dictation_50_words_join_each_partial",dic,1000))
audio=[bytes(160) for _ in range(500)]; video=[bytes(8000) for _ in range(150)]
out.append(bench("packetize_video_150frames_1050pkts",lambda n:[packetize("video",video,seq_start=500) for _ in range(n)],100))
pkts=packetize("audio",audio)+packetize("video",video,seq_start=500)
def jb(n):
    for _ in range(n):
        j=JitterBuffer()
        for p in pkts: j.push(p)
out.append(bench("jitter_push_1550pkts_in_order",jb,100))
def combined(n):
    av=LiveAV()
    for i in range(n): av.audio(0.2 if i%2 else 0.001); av.video([i%256]*4096)
out.append(bench("combined_audio_plus_video64_pair_current_headline_path",combined,2000))
res={"synthetic":True,"python":sys.version.split()[0],"results":out,
 "budgets_us":{"audio_20ms":20000,"video_33ms_at_30fps":33333},
 "reading":"camera perceptual_sig dominates and scales with pixels; VAD scalar, "
           "jitter and packetize are negligible; PCM energy (missing from current "
           "code) is the second real cost. Dictation join is O(words^2) total."}
print(json.dumps(res,indent=2))
json.dump(res,open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'bench-python.json'),'w'),indent=2)

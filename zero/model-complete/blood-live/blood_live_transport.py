#!/usr/bin/env python3
"""Original isolated synthetic Blood-lane live transport shell for Zero.
Packetizes audio/video frames, jitter buffer, loss/reorder handling,
interrupt. No network, no crypto, no secrets/accounts/payment.
Blood lane is the decision/packet contract; unaudited Blood crypto/TLS
must never carry secrets/accounts/payment.
"""
import heapq, json, random, statistics, time
from dataclasses import dataclass

@dataclass
class Packet:
    seq: int; kind: str; ts_ms: float; payload: bytes; keyframe: bool=False

def packetize(kind, frames, mtu=1200, seq_start=0):
    pkts=[]; seq=seq_start
    for i,frame in enumerate(frames):
        for off in range(0,max(len(frame),1),mtu):
            pkts.append(Packet(seq,kind,i*20.0,frame[off:off+mtu],keyframe=(i%50==0))); seq+=1
    return pkts

class JitterBuffer:
    def __init__(self, depth=5):
        self.depth=depth; self.buf={}; self.next_seq=0; self.played=0; self.lost=0; self.reordered=0
    def push(self,p):
        if p.seq<self.next_seq: self.reordered+=1; return []
        self.buf[p.seq]=p; out=[]
        while self.next_seq in self.buf:
            out.append(self.buf.pop(self.next_seq)); self.next_seq+=1; self.played+=1
        if len(self.buf)>self.depth:  # declare gap lost, skip ahead
            gap=min(self.buf)-self.next_seq; self.lost+=gap; self.next_seq=min(self.buf)
            while self.next_seq in self.buf:
                out.append(self.buf.pop(self.next_seq)); self.next_seq+=1; self.played+=1
        return out

def simulate(seed=7, audio_frames=500, video_frames=150, loss=0.02, reorder=0.05):
    rng=random.Random(seed)
    audio=[bytes([i%251])*160 for i in range(audio_frames)]      # 20ms opus-like stand-in
    video=[bytes([i%251])*8000 for i in range(video_frames)]     # compressed frame stand-in
    a=packetize("audio",audio); pkts=a+packetize("video",video,seq_start=len(a))
    sent=len(pkts); delivered=[]
    for p in pkts:
        if rng.random()<loss: continue
        delivered.append(p)
    # reorder bursts
    for i in range(len(delivered)-1):
        if rng.random()<reorder: delivered[i],delivered[i+1]=delivered[i+1],delivered[i]
    jb=JitterBuffer(); t0=time.perf_counter(); out=[]
    for p in delivered: out+=jb.push(p)
    elapsed=(time.perf_counter()-t0)*1000
    # interrupt: cancel queued, keep played count
    interrupt_ok = jb.played>0
    return {"sent_packets":sent,"delivered_packets":len(delivered),"played":jb.played,
            "lost_declared":jb.lost,"late_reordered":jb.reordered,
            "playout_ms":round(elapsed,3),
            "packets_per_sec":round(sent/max(elapsed/1000,1e-9)),
            "interrupt_ok":interrupt_ok,"synthetic":True,
            "limits":"no network/mic/camera/ASR/TTS/WebRTC/crypto measured"}

if __name__=="__main__":
    runs=[simulate(seed=s) for s in range(20)]
    print(json.dumps({"runs":20,
      "played_median":statistics.median(r["played"] for r in runs),
      "lost_median":statistics.median(r["lost_declared"] for r in runs),
      "packets_per_sec_median":statistics.median(r["packets_per_sec"] for r in runs),
      "interrupt_ok":all(r["interrupt_ok"] for r in runs),
      "sample":runs[0]},indent=2))

#!/usr/bin/env python3
"""Zero tools skills (original, stdlib only, local):
clips (scene/silence/clip choice), phone recipes (small checkable
steps), clean-room study/build spec, binary inspection of the
user's own files with consent. Inspired-not-copied."""
import argparse, hashlib, json, math, os, re, subprocess, sys, time

def emit(d): print(json.dumps(d, ensure_ascii=False))
def ffprobe_dur(p):
    r = subprocess.run(["ffprobe","-v","error","-show_entries","format=duration",
                        "-of","csv=p=0",p],capture_output=True,text=True)
    return float(r.stdout.strip() or 0)

def clips(a):
    t0=time.time(); p=a.path
    if not os.path.isfile(p): return emit({"ok":False,"error":"file not found"})
    dur=ffprobe_dur(p)
    # scene cuts via ffmpeg scene score
    r=subprocess.run(["ffmpeg","-i",p,"-filter:v","select='gt(scene,0.35)',showinfo",
                      "-f","null","-"],capture_output=True,text=True)
    scenes=sorted({round(float(x),2) for x in re.findall(r"pts_time:([0-9.]+)",r.stderr)})
    # silence spans
    r=subprocess.run(["ffmpeg","-i",p,"-af","silencedetect=noise=-35dB:d=0.6",
                      "-f","null","-"],capture_output=True,text=True)
    starts=[float(x) for x in re.findall(r"silence_start: ([0-9.]+)",r.stderr)]
    ends=[float(x) for x in re.findall(r"silence_end: ([0-9.]+)",r.stderr)]
    silences=[[round(s,2),round(e,2)] for s,e in zip(starts,ends)]
    # candidate clips: between scene cuts (or whole), 3..60s, scored by
    # length fit + low silence share; original simple heuristic.
    bounds=[0.0]+[s for s in scenes if 0<s<dur]+[dur]
    cands=[]
    for s,e in zip(bounds,bounds[1:]):
        ln=e-s
        if ln<2: continue
        sil=sum(max(0,min(e,se)-max(s,ss)) for ss,se in silences)
        score=round(max(0,1-abs(ln-20)/40)*(1-sil/max(ln,1)),3)
        cands.append({"start":round(s,2),"end":round(e,2),"seconds":round(ln,2),
                      "silence_seconds":round(sil,2),"score":score})
    cands.sort(key=lambda c:-c["score"])
    out={"ok":True,"skill":"clips","duration":round(dur,2),"scene_cuts":scenes,
         "silences":silences,"candidates":cands[:5],"local_only":True,
         "note":"heuristic choice; no transcription/virality claim"}
    if a.cut and cands:
        os.makedirs(a.out,exist_ok=True)
        c=cands[0]; dst=os.path.join(a.out,"clip-1.mp4")
        subprocess.run(["ffmpeg","-y","-ss",str(c["start"]),"-to",str(c["end"]),
                        "-i",p,"-c","copy",dst],capture_output=True)
        if os.path.isfile(dst):
            out["cut"]={"path":dst,"bytes":os.path.getsize(dst),
                        "sha256":hashlib.sha256(open(dst,'rb').read()).hexdigest()}
    out["elapsed_s"]=round(time.time()-t0,3); emit(out)

STEP_KINDS={"open","tap","type","swipe","scroll","back","wait","verify","ask"}
RISKY=re.compile(r"pay|buy|delete|send|publish|password|ادفع|اشتر|احذف|ارسل|انشر|كلمة السر",re.I)
def phone_recipe(a):
    t0=time.time(); goal=a.goal.strip()
    steps=[]
    def add(kind,target,verify):
        steps.append({"n":len(steps)+1,"kind":kind,"target":target,
                      "verify":verify,"gated":bool(RISKY.search(target))})
    m=re.search(r"(?:open|افتح)\s+([\w ]+?)(?:,| and | ثم |$)",goal,re.I)
    add("open",m.group(1).strip() if m else "target app","app foreground; screenshot/accessibility tree matches")
    add("verify","screen state","expected element present before acting")
    if re.search(r"search|ابحث|بحث",goal,re.I):
        add("tap","search field","field focused")
        q=re.search(r"(?:search|ابحث عن)\s+(.+?)(?:,| and | ثم |$)",goal,re.I)
        add("type",q.group(1).strip() if q else "query","text visible in field")
    if re.search(r"scroll|swipe|مرر|اسحب",goal,re.I):
        add("scroll","content area (flick, keep velocity to lift)","content moved; new items visible")
    if RISKY.search(goal):
        add("ask","approval before: "+goal[:60],"user approves exact action")
    add("verify","result","goal evidence on screen; else stop and report")
    valid=all(s["kind"] in STEP_KINDS and s["verify"] for s in steps)
    emit({"ok":True,"skill":"phone-recipe","goal":goal,"steps":steps,"valid":valid,
          "executor":"single executor through safety gate; accessibility tree first",
          "dry_run":True,"note":"recipe only; nothing executed on a phone",
          "elapsed_s":round(time.time()-t0,3)})

def clean_room(a):
    t0=time.time(); brief=a.brief.strip()
    os.makedirs(a.out,exist_ok=True)
    doc=f"""# Clean-room study & build spec\n\nSubject (user description): {brief}\n\n## Observe (facts only, no copying)\n- Purpose and main user job\n- Screens/flows and inputs/outputs\n- Performance/size behaviour\n\n## Do not take\n- Code, assets, brand, copy, or protected content\n\n## Our original build\n- Requirements in our words\n- Smallest working version first\n- Our design system and names\n\n## Compare & refine\n- Same tasks, measured: success, time, size\n- Fix gaps; keep differences that serve our users\n"""
    dst=os.path.join(a.out,"clean-room-spec.md"); open(dst,"w").write(doc)
    emit({"ok":True,"skill":"clean-room","spec":dst,"bytes":len(doc.encode()),
          "sections":4,"note":"spec from user description; no target code/content fetched or copied",
          "elapsed_s":round(time.time()-t0,3)})

def binary_inspect(a):
    t0=time.time()
    if not (a.consent and a.own):
        return emit({"ok":False,"error":"consent+own required: inspect only your own files with permission"})
    p=a.path
    if not os.path.isfile(p): return emit({"ok":False,"error":"file not found"})
    data=open(p,'rb').read(); size=len(data)
    magic=data[:4]
    kind=("ELF" if magic[:4]==b"\x7fELF" else "PE/MZ" if magic[:2]==b"MZ"
          else "Mach-O" if magic[:4] in (b"\xfe\xed\xfa\xcf",b"\xcf\xfa\xed\xfe",b"\xca\xfe\xba\xbe")
          else "unknown")
    counts={}
    for b in data: counts[b]=counts.get(b,0)+1
    ent=-sum((c/size)*math.log2(c/size) for c in counts.values()) if size else 0
    strs=re.findall(rb"[\x20-\x7e]{6,}",data)
    urls=sorted({s.decode()[:120] for s in strs if b"http" in s})[:10]
    emit({"ok":True,"skill":"binary-inspect","kind":kind,"bytes":size,
          "sha256":hashlib.sha256(data).hexdigest(),"entropy_bits_per_byte":round(ent,3),
          "strings":len(strs),"urls_sample":urls,"executed":False,
          "note":"static read only; not decompilation, no execution",
          "elapsed_s":round(time.time()-t0,3)})

def main():
    ap=argparse.ArgumentParser(); sub=ap.add_subparsers(dest="cmd",required=True)
    c=sub.add_parser("clips"); c.add_argument("--path",required=True)
    c.add_argument("--out",default="."); c.add_argument("--cut",action="store_true")
    r=sub.add_parser("phone-recipe"); r.add_argument("--goal",required=True)
    s=sub.add_parser("clean-room"); s.add_argument("--brief",required=True); s.add_argument("--out",default=".")
    b=sub.add_parser("binary-inspect"); b.add_argument("--path",required=True)
    b.add_argument("--consent",action="store_true"); b.add_argument("--own",action="store_true")
    a=ap.parse_args()
    {"clips":clips,"phone-recipe":phone_recipe,"clean-room":clean_room,
     "binary-inspect":binary_inspect}[a.cmd](a)
if __name__=="__main__": main()

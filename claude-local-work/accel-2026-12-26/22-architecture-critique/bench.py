import os, re, time, hashlib, gzip, json, resource, statistics
from collections import defaultdict
ROOT=os.path.expanduser("~/workspace/accel-2026-12-26")
files=[]
for dp,dn,fn in os.walk(ROOT):
    if "22-architecture" in dp or "target" in dp: continue
    for f in fn:
        p=os.path.join(dp,f)
        if f.endswith((".md",".py",".rs",".mjs",".json",".txt",".toml")) and os.path.getsize(p)<2_000_000:
            files.append(p)
files.sort()
corpus={p:open(p,errors="ignore").read() for p in files}
total_bytes=sum(len(v.encode()) for v in corpus.values())
print(f"corpus files={len(files)} bytes={total_bytes}")

def norm(s):
    s=re.sub(r"[\u064b-\u0652\u0640]","",s)
    return s.replace("أ","ا").replace("إ","ا").replace("آ","ا").replace("ة","ه").replace("ى","ي").lower()
# Experiment A: long-context retrieval: full scan vs inverted index + card
queries=["ذاكرة","تكلفة","سياق","امتناع","cache","rust","sha256","HOLD","امان","سرعة"]
def brute(q):
    nq=norm(q); return {p for p,t in corpus.items() if nq in norm(t)}
t0=time.perf_counter(); index=defaultdict(set)
for p,t in corpus.items():
    for w in set(re.findall(r"[A-Za-z0-9_]+|[\u0600-\u06FF]+",norm(t))): index[w].add(p)
idx_build=time.perf_counter()-t0
idx_bytes=sum(len(k.encode())+sum(len(x) for x in v) for k,v in index.items())
resA=[]
for q in queries:
    t0=time.perf_counter(); truth=brute(q); t_brute=time.perf_counter()-t0
    t0=time.perf_counter(); got=index.get(norm(q),set()); t_idx=time.perf_counter()-t0
    card_bytes=sum(96 for _ in got)  # 96B reference card per hit (structure-fix)
    resA.append(dict(q=q,hits=len(truth),recall=len(got&truth)/max(1,len(truth)),
        brute_ms=round(t_brute*1000,2),idx_ms=round(t_idx*1000,3),
        full_bytes=total_bytes,card_bytes=card_bytes))
    print("A",resA[-1])
print(f"A index_build_s={idx_build:.3f} index_bytes~{idx_bytes} vocab={len(index)}")

# Experiment B: incremental hashing real tree: full vs fingerprint cache (size+mtime)
allf=[]
for dp,dn,fn in os.walk(ROOT):
    if "22-architecture" in dp: continue
    for f in fn: allf.append(os.path.join(dp,f))
def full_hash():
    h={}
    for p in allf:
        try: h[p]=hashlib.sha256(open(p,'rb').read()).hexdigest()
        except: pass
    return h
t0=time.perf_counter(); h1=full_hash(); t_full=time.perf_counter()-t0
cache={p:(os.path.getsize(p),os.stat(p).st_mtime_ns,v) for p,v in h1.items()}
t0=time.perf_counter(); hits=0
for p in allf:
    c=cache.get(p)
    if c and c[0]==os.path.getsize(p) and c[1]==os.stat(p).st_mtime_ns: hits+=1
t_incr=time.perf_counter()-t0
print(f"B files={len(allf)} full_hash_s={t_full:.3f} incremental_s={t_incr:.4f} hits={hits} speedup={t_full/max(t_incr,1e-9):.1f}x")
# touch 1% files in memory simulation: fingerprint mismatch rate
print(f"B if 1% changed: rehash cost ~{0.01*t_full:.3f}s + scan {t_incr:.4f}s")

# Experiment C: context compression real reports
md=[p for p in files if p.endswith("REPORT.md")]
raw=b"".join(open(p,'rb').read() for p in md)
gz=gzip.compress(raw,9)
print(f"C reports={len(md)} raw={len(raw)} gzip9={len(gz)} ratio={len(raw)/len(gz):.2f}x")

# Experiment D: dedup content-addressed on real tree
seen={}; dup=0; dup_bytes=0; tot=0
for p in allf:
    try:
        b=open(p,'rb').read(); tot+=len(b); d=hashlib.sha256(b).hexdigest()
        if d in seen: dup+=1; dup_bytes+=len(b)
        else: seen[d]=p
    except: pass
print(f"D total={tot} dup_files={dup} dup_bytes={dup_bytes} saving={100*dup_bytes/max(1,tot):.2f}%")

# Experiment E: deterministic rule coverage: factual questions answerable without model
# count reports containing explicit numeric result lines vs not
num=re.compile(r"\d+(\.\d+)?\s*(%|×|x|KB|MB|بايت|s\b|ms)")
withnum=sum(1 for p in md if num.search(corpus[p]))
print(f"E reports_with_numbers={withnum}/{len(md)}")
print(f"RSS_KB={resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}")
json.dump(dict(corpus_files=len(files),corpus_bytes=total_bytes,A=resA,
  idx_build_s=idx_build,idx_bytes=idx_bytes,
  B=dict(files=len(allf),full_s=t_full,incr_s=t_incr,hits=hits),
  C=dict(reports=len(md),raw=len(raw),gzip=len(gz)),
  D=dict(total=tot,dup=dup,dup_bytes=dup_bytes),
  E=dict(withnum=withnum,reports=len(md))),
  open(os.path.join(os.path.dirname(__file__),"results.json"),"w"),ensure_ascii=False,indent=1)

# Experiment F: substring-expanded index lookup (vocab scan) recall recovery
for q in queries:
    truth=brute(q); nq=norm(q)
    t0=time.perf_counter(); got=set()
    for w,ps in index.items():
        if nq in w: got|=ps
    print(f"F {q} recall={len(got&truth)/max(1,len(truth)):.3f} ms={(time.perf_counter()-t0)*1000:.1f} vocab_scan={len(index)}")

#!/usr/bin/env python3
"""Real-task test on Ansy's actual local work files. No simulation of model/product.
Tasks operate on real reports/results in accel-2026-12-26. Deterministic, evidence-checked.
Cost/tokens: NOT measured (no model_usage) - declared, not invented.
"""
import os, json, hashlib, time, resource, re, collections, pathlib
ROOT = pathlib.Path.home()/"workspace/accel-2026-12-26"
OUT = ROOT/"20-real-tasks"
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def timed(name, fn):
    t0=time.perf_counter(); c0=time.process_time()
    ok, evidence, ctx_in, ctx_out = fn()
    dt=time.perf_counter()-t0; cpu=time.process_time()-c0
    rss=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return {"task":name,"success":bool(ok),"evidence":evidence,"wall_s":round(dt,4),
            "cpu_s":round(cpu,4),"context_in_bytes":ctx_in,"context_out_bytes":ctx_out,
            "peak_rss_kb":rss,"interventions":0}

reports=sorted(ROOT.rglob("REPORT.md"))
results=sorted(ROOT.rglob("results.json"))
allfiles=[p for p in ROOT.rglob("*") if p.is_file() and "20-real-tasks" not in str(p) and "20-structure-fix" not in str(p)]

def t1():
    rows=[(str(p.relative_to(ROOT)),p.stat().st_size,sha(p)) for p in reports]
    return len(rows)>=30, {"reports":len(rows),"total_bytes":sum(r[1] for r in rows)}, sum(r[1] for r in rows), len(json.dumps(rows))
def t2():
    ok=0; bad=[]
    for p in results:
        try: json.loads(p.read_text()); ok+=1
        except Exception as e: bad.append(str(p))
    return ok==len(results) and ok>=10, {"valid_json":ok,"invalid":bad}, sum(p.stat().st_size for p in results), ok
def t3():
    hits=collections.Counter(); total=0
    for p in reports:
        txt=p.read_text(errors="ignore"); total+=len(txt.encode())
        for kw in ["HOLD","blocked","CI","sha256","ألف ضعف","غير مقاس","not measured","TODO"]:
            hits[kw]+=txt.count(kw)
    return hits["sha256"]>0, dict(hits), total, len(json.dumps(hits,ensure_ascii=False))
def t4():
    seen={}; dup=0; total=0
    for p in allfiles:
        if p.stat().st_size>5_000_000: continue
        h=sha(p); total+=p.stat().st_size
        if h in seen: dup+=1
        seen[h]=str(p)
    return True, {"files_hashed":len(seen)+dup,"duplicate_content_files":dup,"unique":len(seen)}, total, len(seen)
def t5():
    # Arabic normalization search (real reports)
    def norm(s):
        s=re.sub(r"[\u064b-\u0652\u0640]","",s)
        return s.replace("ة","ه").replace("ى","ي").replace("إ","ا").replace("أ","ا")
    found=0; total=0
    for p in reports:
        txt=norm(p.read_text(errors="ignore")); total+=len(txt.encode())
        found+=txt.count(norm("الذاكرة"))+txt.count(norm("التكلفة"))
    return found>0, {"normalized_hits_memory_cost":found}, total, found
def t6():
    broken=[]; checked=0; total=0
    for p in reports:
        txt=p.read_text(errors="ignore"); total+=len(txt.encode())
        for m in re.findall(r"sandbox://workspace/([^\s\)]+)",txt):
            checked+=1
            if not (pathlib.Path.home()/"workspace"/m).exists(): broken.append(m)
    return True, {"sandbox_links_checked":checked,"broken":len(broken),"broken_sample":broken[:5]}, total, checked
def t7():
    largest=sorted(allfiles,key=lambda p:p.stat().st_size,reverse=True)[:10]
    rows=[(str(p.relative_to(ROOT)),p.stat().st_size) for p in largest]
    return rows[0][1]>0, {"largest":rows}, sum(r[1] for r in rows), len(json.dumps(rows))
def t8():
    # Extract every sha256-looking token from reports, count unique (evidence audit)
    toks=set(); total=0
    for p in reports:
        txt=p.read_text(errors="ignore"); total+=len(txt.encode())
        toks.update(re.findall(r"\b[0-9a-f]{64}\b",txt))
    return len(toks)>0, {"unique_full_sha256_in_reports":len(toks)}, total, len(toks)
def t9():
    # Build index by wave directory with file counts/bytes (real inventory)
    idx={}
    for p in allfiles:
        wave=p.relative_to(ROOT).parts[0]
        idx.setdefault(wave,[0,0]); idx[wave][0]+=1; idx[wave][1]+=p.stat().st_size
    return len(idx)>=15, {"waves":len(idx),"files":sum(v[0] for v in idx.values())}, sum(v[1] for v in idx.values()), len(json.dumps(idx))
def t10():
    # Verify Rust source files present and count lines (real code inventory, not run)
    rs=[p for p in allfiles if p.suffix==".rs"]
    lines=sum(len(p.read_text(errors="ignore").splitlines()) for p in rs)
    return len(rs)>0, {"rust_files":len(rs),"rust_lines":lines}, sum(p.stat().st_size for p in rs), lines

tasks=[("جرد تقارير حقيقية وبصماتها",t1),("تحقق JSON نتائج حقيقية",t2),
("بحث عوائق/HOLD/CI في التقارير",t3),("كشف ملفات مكررة المحتوى",t4),
("بحث عربي مطبّع ذاكرة/تكلفة",t5),("فحص روابط sandbox في التقارير",t6),
("أكبر ملفات العمل",t7),("تدقيق بصمات sha256 مذكورة",t8),
("فهرس موجات العمل",t9),("جرد كود Rust الحقيقي",t10)]
rows=[timed(n,f) for n,f in tasks]
summary={"date":"2026-12-26","source":"real local files ~/workspace/accel-2026-12-26",
 "tasks":rows,"success":f"{sum(r['success'] for r in rows)}/{len(rows)}",
 "total_wall_s":round(sum(r['wall_s'] for r in rows),4),
 "total_context_in_bytes":sum(r['context_in_bytes'] for r in rows),
 "interventions":0,"cost_tokens":"NOT MEASURED - no model_usage; not invented",
 "limits":"Local deterministic file tasks only. No model, browser, WhatsApp/Telegram, device, network, booking/payment/publishing. Does not prove Muse vs Mute product superiority."}
(OUT/"results.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2))
print(json.dumps(summary,ensure_ascii=False,indent=2))

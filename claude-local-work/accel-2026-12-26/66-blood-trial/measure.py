import subprocess,time,resource,os,json,sys
def run(cmd,timeout=45):
    before=resource.getrusage(resource.RUSAGE_CHILDREN)
    t=time.perf_counter()
    try:
        p=subprocess.run(cmd,capture_output=True,text=True,timeout=timeout)
        rc=p.returncode; out=p.stdout; err=p.stderr
    except subprocess.TimeoutExpired as e:
        rc='timeout'; out=(e.stdout or b'').decode() if isinstance(e.stdout,bytes) else (e.stdout or ''); err=(e.stderr or b'').decode() if isinstance(e.stderr,bytes) else (e.stderr or '')
    dt=time.perf_counter()-t
    after=resource.getrusage(resource.RUSAGE_CHILDREN)
    return dict(rc=rc,seconds=round(dt,3),stdout_bytes=len(out.encode()),stderr=err.strip()[:500],child_maxrss_kb=after.ru_maxrss,preview=out.strip()[:300])
pages=[
 ('example','https://example.com/'),
 ('wikipedia-en','https://en.wikipedia.org/wiki/Web_browser'),
 ('wikipedia-ar','https://ar.wikipedia.org/wiki/%D9%85%D8%AA%D8%B5%D9%81%D8%AD_%D9%88%D9%8A%D8%A8'),
 ('hackernews','https://news.ycombinator.com/'),
 ('github-blood','https://github.com/context-dot-dev/blood-browser'),
]
results={}
for name,url in pages:
    r=run(['python3','run-blood.py','markdown','--timeout-ms','30000',url])
    results[name]=r; print(name,json.dumps(r,ensure_ascii=False))
json.dump(results,open('blood-pages.json','w'),ensure_ascii=False,indent=2)

import subprocess,time,resource,os,json,statistics
proxy=os.environ['https_proxy']
def run(cmd,timeout=45):
    t=time.perf_counter()
    try:
        p=subprocess.run(cmd,capture_output=True,text=True,timeout=timeout)
        rc, out, err=p.returncode,p.stdout,p.stderr
    except subprocess.TimeoutExpired as e:
        rc='timeout'; out=''; err=str(e)
    dt=time.perf_counter()-t
    rss=resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
    return dict(rc=rc,seconds=round(dt,3),stdout_bytes=len(out.encode()),stderr=err.strip()[:400],child_maxrss_kb=rss,preview=out.strip()[:240])
pages=[('example','https://example.com/'),('wikipedia-en','https://en.wikipedia.org/wiki/Web_browser'),('wikipedia-ar','https://ar.wikipedia.org/wiki/%D9%85%D8%AA%D8%B5%D9%81%D8%AD_%D9%88%D9%8A%D8%A8'),('hackernews','https://news.ycombinator.com/'),('github-blood','https://github.com/context-dot-dev/blood-browser')]
res={}
for name,url in pages:
    runs=[run(['python3','run-blood.py','markdown','--proxy',proxy,'--timeout-ms','30000',url]) for _ in range(3)]
    ok=[r for r in runs if r['rc']==0]
    res[name]=dict(runs=runs,success=f"{len(ok)}/3",median_seconds=round(statistics.median([r['seconds'] for r in runs]),3),bytes=runs[-1]['stdout_bytes'])
    print(name,res[name]['success'],'median',res[name]['median_seconds'],'bytes',res[name]['bytes'],'rcs',[r['rc'] for r in runs],'err',runs[-1]['stderr'][:160])
json.dump(res,open('blood-pages.json','w'),ensure_ascii=False,indent=2)

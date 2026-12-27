import subprocess,time,os,json
def tree_rss(root):
    pp={}; rss={}
    for d in os.listdir('/proc'):
        if not d.isdigit(): continue
        try:
            st=open(f'/proc/{d}/status').read()
            ppid=int([l for l in st.splitlines() if l.startswith('PPid:')][0].split()[1])
            vm=[l for l in st.splitlines() if l.startswith('VmRSS:')]
            pp[int(d)]=ppid; rss[int(d)]=int(vm[0].split()[1]) if vm else 0
        except Exception: pass
    total=0; stack=[root]; seen=set()
    while stack:
        p=stack.pop()
        if p in seen: continue
        seen.add(p); total+=rss.get(p,0)
        stack += [c for c,par in pp.items() if par==p]
    return total,len(seen)
def measure(cmd,env=None,timeout=60):
    t=time.perf_counter(); p=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env=env)
    peak=0; procs=0
    while p.poll() is None:
        r,n=tree_rss(p.pid); peak=max(peak,r); procs=max(procs,n); time.sleep(0.02)
        if time.perf_counter()-t>timeout: p.kill(); break
    out,err=p.communicate()
    return dict(rc=p.returncode,seconds=round(time.perf_counter()-t,3),peak_rss_kb=peak,peak_processes=procs,bytes=len(out.encode()),err=err.strip()[-200:])
proxy=os.environ['https_proxy']
res={}
for name,url in [('example','https://example.com/'),('wikipedia-en','https://en.wikipedia.org/wiki/Web_browser'),('github','https://github.com/context-dot-dev/blood-browser')]:
    res['blood-'+name]=measure(['python3','run-blood.py','markdown','--proxy',proxy,url])
    print('blood',name,res['blood-'+name])
# chrome via relay script would need server; reuse local page for memory floor + public example through relay by importing? simple: local file
html='file://'+os.path.join(os.getcwd(),'test.html')
chrome=os.path.expanduser('~/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell')
env=dict(os.environ); env['HOME']=os.path.join(os.getcwd(),'home')
res['chrome-local']=measure([chrome,'--no-sandbox','--disable-gpu','--disable-dev-shm-usage',f'--user-data-dir={os.getcwd()}/chrome-mem-profile','--dump-dom',html],env=env)
print('chrome-local',res['chrome-local'])
res['blood-local']=measure(['python3','run-blood.py','markdown','--html',open('test.html').read(),'https://example.com/'])
print('blood-local',res['blood-local'])
json.dump(res,open('memory.json','w'),indent=2)

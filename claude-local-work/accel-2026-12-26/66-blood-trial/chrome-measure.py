import socket,threading,urllib.parse,base64,os,subprocess,time,statistics,json,select
u=urllib.parse.urlparse(os.environ['https_proxy'])
auth=base64.b64encode(f"{urllib.parse.unquote(u.username)}:{urllib.parse.unquote(u.password)}".encode()).decode()
srv=socket.socket(); srv.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); srv.bind(('127.0.0.1',0)); srv.listen(50); port=srv.getsockname()[1]
def handle(c):
    try:
        data=b''
        while b'\r\n\r\n' not in data:
            x=c.recv(65536)
            if not x: return
            data+=x
        head,rest=data.split(b'\r\n\r\n',1)
        lines=head.split(b'\r\n'); method,target=lines[0].split()[:2]
        up=socket.create_connection((u.hostname,u.port),timeout=15)
        if method==b'CONNECT':
            up.sendall(b'CONNECT '+target+b' HTTP/1.1\r\nHost: '+target+b'\r\nProxy-Authorization: Basic '+auth.encode()+b'\r\n\r\n')
            resp=b''
            while b'\r\n\r\n' not in resp: resp+=up.recv(65536)
            c.sendall(resp.split(b'\r\n\r\n',1)[0]+b'\r\n\r\n')
            if rest: up.sendall(rest)
        else:
            # absolute-form HTTP request: inject auth header
            up.sendall(head+b'\r\nProxy-Authorization: Basic '+auth.encode()+b'\r\n\r\n'+rest)
        socks=[c,up]
        while True:
            r,_,_=select.select(socks,[],[],30)
            if not r: break
            for s in r:
                x=s.recv(65536)
                if not x: raise EOFError
                (up if s is c else c).sendall(x)
    except Exception:
        pass
    finally:
        try:c.close()
        except:pass
def serve():
    while True:
        c,_=srv.accept(); threading.Thread(target=handle,args=(c,),daemon=True).start()
threading.Thread(target=serve,daemon=True).start()
chrome=os.path.expanduser('~/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell')
pages=[('example','https://example.com/'),('wikipedia-en','https://en.wikipedia.org/wiki/Web_browser'),('wikipedia-ar','https://ar.wikipedia.org/wiki/%D9%85%D8%AA%D8%B5%D9%81%D8%AD_%D9%88%D9%8A%D8%A8'),('hackernews','https://news.ycombinator.com/'),('github-blood','https://github.com/context-dot-dev/blood-browser')]
res={}
env=dict(os.environ); env['HOME']=os.path.join(os.getcwd(),'home')
for name,url in pages:
    runs=[]
    for i in range(3):
        cmd=[chrome,'--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--ignore-certificate-errors',f'--user-data-dir={os.getcwd()}/chrome-profile-{name}-{i}',f'--proxy-server=http://127.0.0.1:{port}','--virtual-time-budget=20000','--dump-dom',url]
        t=time.perf_counter()
        try:
            p=subprocess.run(cmd,capture_output=True,text=True,timeout=50,env=env)
            runs.append(dict(rc=p.returncode,seconds=round(time.perf_counter()-t,3),bytes=len(p.stdout.encode()),err=p.stderr.strip()[-250:]))
        except Exception as e:
            runs.append(dict(rc='timeout',seconds=round(time.perf_counter()-t,3),bytes=0,err=str(e)))
    res[name]=dict(runs=runs,success=f"{sum(r['rc']==0 and r['bytes']>500 for r in runs)}/3",median_seconds=round(statistics.median([r['seconds'] for r in runs]),3),bytes=runs[-1]['bytes'])
    print(name,res[name]['success'],'median',res[name]['median_seconds'],'bytes',res[name]['bytes'],'rcs',[r['rc'] for r in runs])
json.dump(res,open('chrome-pages.json','w'),indent=2)

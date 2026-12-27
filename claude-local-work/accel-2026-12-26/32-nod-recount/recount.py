import os,re,json,subprocess,sys
PAT=re.compile(r'n8n-io/nod|nod\.n8n\.io|io\.n8n\.nod|\bNOD_[A-Za-z0-9_]+|\b[Nn][Oo][Dd]\b',re.I|re.ASCII)
ACT=re.compile(r'\bNOD_[A-Za-z0-9_]+')
REQ={'README.md','THIRD-PARTY-NOTICES.md','UPSTREAM.md','desktop/CHANGELOG.md','docs/upstream-sync.md','docs/upstream.md'}
RULE={'scripts/nod-sweep.mjs','tests/nod-sweep.test.ts','scripts/old-name-sweep.mjs','tests/old-name-sweep.test.ts'}
def files(root):
    out=[]
    for dp,dn,fn in os.walk(root):
        dn[:]=[d for d in dn if d not in ('.git','node_modules')]
        for f in fn: out.append(os.path.relpath(os.path.join(dp,f),root))
    return sorted(out)
def count_py(root):
    tot=req=act=mov=0; tf=set(); binf=0; n=0
    for rel in files(root):
        if rel in RULE: continue
        p=os.path.join(root,rel)
        try: data=open(p,'rb').read()
        except: continue
        n+=1
        if b'\0' in data[:8000]: binf+=1; continue
        text=data.decode('utf-8','replace')
        ms=list(PAT.finditer(text))
        if not ms: continue
        tf.add(rel); tot+=len(ms)
        if rel in REQ: req+=len(ms)
        else:
            a=sum(1 for m in ms if ACT.fullmatch(m.group(0)) or ACT.match(m.group(0)) and m.group(0).startswith('NOD_'))
            # action = match text is uppercase NOD_ identifier
            a=sum(1 for m in ms if re.fullmatch(r'NOD_[A-Za-z0-9_]+',m.group(0)))
            act+=a; mov+=len(ms)-a
    return dict(total=tot,required=req,action=act,movable=mov,files_with=len(tf),files_scanned=n,binary_skipped=binf)
def count_grep(root):
    # independent: grep -Pio per category on same file set (text files only list from python binary check)
    tot=req=act=mov=0
    for rel in files(root):
        if rel in RULE: continue
        p=os.path.join(root,rel)
        try: data=open(p,'rb').read()
        except: continue
        if b'\0' in data[:8000]: continue
        r=subprocess.run(['grep','-a','-Pio',r'n8n-io/nod|nod\.n8n\.io|io\.n8n\.nod|\bNOD_[A-Za-z0-9_]+|\b[Nn][Oo][Dd]\b',p],capture_output=True,text=True)
        ms=r.stdout.splitlines()
        if not ms: continue
        tot+=len(ms)
        if rel in REQ: req+=len(ms)
        else:
            a=sum(1 for m in ms if re.fullmatch(r'NOD_[A-Za-z0-9_]+',m)); act+=a; mov+=len(ms)-a
    return dict(total=tot,required=req,action=act,movable=mov)
B=os.path.expanduser('~/workspace/goals/ansy-nod-arabic-rtl-and-ux-improvements/hidden_files/company-2026-12-25')
trees={'fresh-main-9ca08d73':B+'/update-fresh-main/fresh-main','detach-rebuild-work':B+'/detach-rebuild-fresh/work','local-repo-7afdf68c':os.path.expanduser('~/workspace/projects/mute/local-full-2026-12-25/repo')}
res={}
for name,root in trees.items():
    if not os.path.isdir(root): res[name]='missing'; continue
    r1=count_py(root); r2=count_py(root); r3=count_grep(root)
    res[name]=dict(py1=r1,py2=r2,grep=r3,agree=(r1['total']==r2['total']==r3['total'] and r1['required']==r3['required'] and r1['action']==r3['action'] and r1['movable']==r3['movable']))
    print(name,json.dumps(res[name]))
json.dump(res,open(os.path.expanduser('~/workspace/accel-2026-12-26/32-nod-recount/results.json'),'w'),indent=1)

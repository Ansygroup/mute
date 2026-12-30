"""Original internal Zero headroom skill: context budget gate.
Pattern idea only from skills list (Headroom/Understand Anything/Get Done);
no public skill installed or copied. Stdlib only, no network/secrets.
"""
import re
SECRET=re.compile(r'(password|otp|seed phrase|recovery|api[_-]?key|token\s*[:=])',re.I)
def est_tokens(text): return max(1,(len(text)+3)//4)
def pack(items,budget_tokens):
    # items: dicts text,kind(pinned|evidence|recent|transient),age
    ranked=sorted(items,key=lambda x:({'pinned':0,'evidence':1,'recent':2,'transient':3}[x['kind']],x.get('age',0)))
    kept=[]; used=0; dropped=0; blocked=0
    for it in ranked:
        if SECRET.search(it['text']):
            blocked+=1; continue
        t=est_tokens(it['text'])
        if used+t<=budget_tokens:
            kept.append(it); used+=t
        else:
            dropped+=1
    return {'kept':kept,'used_tokens':used,'budget':budget_tokens,'dropped':dropped,'blocked_secret':blocked,
            'headroom_tokens':budget_tokens-used}
if __name__=='__main__':
    items=[{'text':'pinned goal '*10,'kind':'pinned','age':9},
           {'text':'evidence result '*20,'kind':'evidence','age':5},
           {'text':'recent chat '*30,'kind':'recent','age':1},
           {'text':'transient noise '*50,'kind':'transient','age':0},
           {'text':'password: hunter2','kind':'recent','age':0}]
    print(pack(items,120))

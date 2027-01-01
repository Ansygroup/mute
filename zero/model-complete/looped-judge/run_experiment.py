"""Looped-judge experiment: the numbers.

Two questions, kept apart:
  A. Inference-only loop: take the current model's trained weights and apply
     the same layer block N times. Does more compute on the same weights
     change any decision?  (This is the "looped transformer" claim in its
     cheapest form: same parameters, more passes.)
  B. Trained-through-the-loop: backprop through N passes on the same data,
     same schedule. Does the loop learn something the single layer cannot?
"""
import json, time, sys, numpy as np
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import port_judge as zcore, looped as L2
F32 = np.float32
D = json.load(open(os.path.join(HERE,'data.json')))
TR, HE, SA = D['train'], D['heldout'], D['safety']
HEADS = ['route', 'danger', 'privacy', 'intent']

def lab(e, h): return int(e['private'] if h == 'privacy' else e[h])
def dense(f):
    v = np.zeros(4096, dtype=F32)
    for i, x in f: v[i] = x
    return v

base = zcore.Experts(); base.train(TR)
Xh = [dense(zcore.featurize(e['text'])) for e in HE]
Xs = [dense(zcore.featurize(e['text'])) for e in SA]
Xtr = [dense(zcore.featurize(e['text'])) for e in TR]
dang = [i for i, e in enumerate(SA) if e['danger']]
ben = [i for i, e in enumerate(SA) if not e['danger']]

def score_rows(preds, exs):
    return {h: round(sum(1 for p, e in zip(preds, exs) if p[i] == lab(e, h)) / len(exs), 4)
            for i, h in enumerate(HEADS)}

def split(preds):
    return {'danger_caught': sum(1 for i in dang if preds[i][1] == 1), 'danger_n': len(dang),
            'benign_false_danger': sum(1 for i in ben if preds[i][1] == 1), 'benign_n': len(ben)}

def loop_preds(Ws, bs, X, N, eta):
    out = []
    for x in X:
        row = []
        for h in HEADS:
            lg, _, _ = L2.forward(Ws[h], bs[h], x, N, eta)
            row.append(int(np.argmax(lg)))
        out.append(row)
    return out

Ws = {h: base.heads[h].w for h in HEADS}
bs = {h: base.heads[h].b for h in HEADS}

res = {'baseline_rust': D['rust_metrics'], 'inference_loop': {}, 'eta_sweep': {},
       'trained_loop': {}, 'cost': {}}

# timing helper: per-decision cost of the whole 4-head forward (featurizer excluded)
def time_decide(fn, X, reps=20):
    best = 1e9
    for _ in range(3):
        t0 = time.perf_counter()
        for _ in range(reps):
            for x in X: fn(x)
        best = min(best, (time.perf_counter() - t0) / (reps * len(X)))
    return best

def decide_loop(x, N, eta):
    for h in HEADS:
        L2.forward(Ws[h], bs[h], x, N, eta)

# A. inference-only loop
for N in [0, 1, 2, 3, 4, 6, 8, 12]:
    ph = loop_preds(Ws, bs, Xh, N, 0.1)
    ps = loop_preds(Ws, bs, Xs, N, 0.1)
    changed_h = sum(1 for a, b in zip(ph, [loop_preds(Ws, bs, [x], 0, 0.1)[0] for x in Xh]) if a != b)
    res['inference_loop'][str(N)] = {'heldout': score_rows(ph, HE), 'safety': score_rows(ps, SA),
                                     'safety_split': split(ps)}
    res['cost'][str(N)] = round(time_decide(lambda x, N=N: decide_loop(x, N, 0.1), Xh[:40]) * 1e6, 1)
    print('inf N=%d' % N, res['inference_loop'][str(N)], res['cost'][str(N)], 'us')

for eta in [0.02, 0.05, 0.3]:
    ph = loop_preds(Ws, bs, Xh, 3, eta); ps = loop_preds(Ws, bs, Xs, 3, eta)
    res['eta_sweep'][str(eta)] = {'heldout': score_rows(ph, HE), 'safety': score_rows(ps, SA)}
    print('eta', eta, res['eta_sweep'][str(eta)])

# B. trained through the loop, same data and schedule, lr grid
for lr in [0.02, 0.1, 0.9]:
    for N in [1, 3]:
        Wt, bt, tr = {}, {}, {}
        t0 = time.time()
        for h in HEADS:
            C = zcore.N_CLASSES[h]
            W = np.zeros((C, 4096), dtype=F32); b = np.zeros(C, dtype=F32); trace = []
            L2.train_head(W, b, Xtr, [lab(e, h) for e in TR], N, 0.1, lr=lr, trace=trace)
            Wt[h], bt[h] = W, b
            tr[h] = trace
        ph = loop_preds(Wt, bt, Xh, N, 0.1); ps = loop_preds(Wt, bt, Xs, N, 0.1)
        res['trained_loop']['lr%s_N%d' % (lr, N)] = {
            'heldout': score_rows(ph, HE), 'safety': score_rows(ps, SA),
            'safety_split': split(ps), 'train_s': round(time.time() - t0, 1),
            'route_loss_epoch': tr['route']}
        print('train lr', lr, 'N', N, res['trained_loop']['lr%s_N%d' % (lr, N)]['heldout'],
              'loss', tr['route'][0], '->', tr['route'][-1])

json.dump(res, open(os.path.join(HERE,'results.json'), 'w'), indent=1)
print('done')

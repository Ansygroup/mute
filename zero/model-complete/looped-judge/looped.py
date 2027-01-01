"""Looped variant, second form: unit-normalised residual passes.

Same parameters as the current model (W: C x 4096, b: C). Each pass:

    s = W z + b            # the layer block
    a = W^T s              # tied up-projection back to feature space
    z <- normalise(z + eta * a/||a||)   # residual on the unit ball

The only difference from looped.py is that the update direction is
unit-normalised, so a pass cannot saturate to a constant vector (the
first form did, and collapsed to one class). N = 0 is exactly the
current model.
"""
import numpy as np
F32 = np.float32
FEATURES = 4096


def _unit(v):
    n = float(np.linalg.norm(v))
    return (v / n).astype(F32) if n > 1e-12 else v


def forward(W, b, x, N, eta):
    z = x
    cache = []
    for _ in range(N):
        s = W @ z + b
        a = W.T @ s
        an = _unit(a)
        u = z + F32(eta) * an
        nu = float(np.linalg.norm(u))
        zn = u / F32(max(nu, 1.0))
        cache.append((z, s, a, an, u, zn, nu))
        z = zn
    return W @ z + b, cache, z


def softmax(s):
    e = np.exp((s - s.max()).astype(np.float64))
    return (e / e.sum()).astype(F32)


def ce_grad(logits, y):
    p = softmax(logits)
    g = p.astype(np.float32).copy(); g[y] -= 1.0
    return g.astype(F32), float(-np.log(max(p[y], 1e-12)))


def train_head(W, b, X, Y, N, eta, epochs=10, lr=0.9, trace=None):
    C = W.shape[0]
    for epoch in range(epochs):
        rate = F32(lr / (1.0 + epoch * 0.35))
        tot = 0.0
        for x, y in zip(X, Y):
            logits, cache, zN = forward(W, b, x, N, eta)
            g, l = ce_grad(logits, y)
            tot += l
            dW = np.outer(g, zN).astype(F32)
            db = g.copy()
            dz = (W.T @ g).astype(F32)
            for (zp, s, a, an, u, zn, nu) in reversed(cache):
                # u = z + eta*an ; z' = u/max(||u||,1)
                scale = F32(1.0 / max(nu, 1.0))
                du = (dz - zn * float(np.dot(zn, dz))).astype(F32) * scale
                # an = a/||a||
                na = float(np.linalg.norm(a))
                if na > 1e-6:
                    da = (du - an * float(np.dot(an, du))).astype(F32) / F32(na)
                else:
                    da = np.zeros_like(du)
                da = (F32(eta) * da).astype(F32)
                dW += np.outer(s, da).astype(F32)
                ds = (W @ da).astype(F32)
                dW += np.outer(ds, zp).astype(F32)
                db += ds
                dz = du + (W.T @ ds).astype(F32)
            for c in range(C):
                b[c] = F32(b[c] + F32(rate * F32(0.1)) * db[c])
                W[c] = (W[c] + rate * dW[c]).astype(F32)
        if trace is not None:
            trace.append(round(tot / len(X), 4))
    return W, b

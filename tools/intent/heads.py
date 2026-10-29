"""
Does a stronger head on the frozen sentence vectors beat the shipped linear one? (prompt A1)

    python tools/intent/heads.py <export.json>      # made by: node tools/intent/train.mjs ... --export <export.json>

Trains several heads on the same training rows and scores them on both frozen exams: raw accuracy, and at a confidence bar the
share answered and how often those are right. Measurement only: nothing here ships; a winner is re-implemented in the engine.
"""
import json, sys, time
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.neural_network import MLPClassifier
from sklearn.neighbors import KNeighborsClassifier

d = json.load(open(sys.argv[1], encoding="utf-8"))
classes = d["classes"]; idx = {c: i for i, c in enumerate(classes)}
def arr(rows): return np.array([r["v"] for r in rows], dtype=np.float32), np.array([idx[r["y"]] for r in rows]), np.array([r["w"] for r in rows], dtype=np.float32)
Xf, yf, wf = arr(d["fit"]); Xt, yt, wt = arr(d["train"])
exams = {"gold": arr(d["gold"]), "gold2": arr(d["gold2"])}
# e5 vectors all look alike (cosine 0.7 to 0.9): centre and rescale each dimension on the training rows before any head
mu = Xt.mean(0); sd = Xt.std(0) + 1e-6
def norm(X): return (X - mu) / sd
Xf, Xt = norm(Xf), norm(Xt)
exams = {k: (norm(X), y, w) for k, (X, y, w) in exams.items()}
none = idx["none"]

def report(name, proba_fn, X, y, bar):
    p = proba_fn(X); k = p.argmax(1); conf = p.max(1)
    right = k == y; ans = conf >= bar
    nact = ((y == none) & (k != none) & ans).sum()
    return f"raw {100*right.mean():5.1f}%  answered {100*ans.mean():3.0f}% at {100*(right[ans].mean() if ans.any() else 1):5.1f}%  none->action {nact}"

def full(model_name, fit):
    t = time.time(); m = fit(Xt, yt, wt); secs = time.time() - t
    fn = m.predict_proba
    # pad to all classes (a class missing from training would shift columns)
    def proba(X):
        p = fn(X); out = np.zeros((len(X), len(classes)), dtype=np.float32); out[:, m.classes_] = p; return out
    print(f"\n{model_name}  (trained in {secs:.0f}s)")
    for en, (X, y, _) in exams.items():
        print(f"  {en:6s} bar 0.5: {report(model_name, proba, X, y, 0.5)}")
        print(f"  {en:6s} bar 0.7: {report(model_name, proba, X, y, 0.7)}")

def lr(C):
    def f(X, y, w):
        return LogisticRegression(C=C, max_iter=600, n_jobs=-1).fit(X, y, sample_weight=w)
    return f
def mlp(h, a):
    def f(X, y, w):
        return MLPClassifier(hidden_layer_sizes=(h,), alpha=a, max_iter=150, early_stopping=False, random_state=1).fit(X, y)
    return f
def knn(k):
    def f(X, y, w):
        return KNeighborsClassifier(n_neighbors=k, weights="distance", metric="cosine").fit(X, y)
    return f

for C in (0.05, 0.3, 1.0): full(f"logistic C={C}", lr(C))
for h, a in ((256, 1e-2), (512, 3e-2)): full(f"mlp {h} alpha={a}", mlp(h, a))
for k in (5, 15): full(f"knn k={k}", knn(k))

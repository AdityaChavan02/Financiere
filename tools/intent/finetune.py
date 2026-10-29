"""
Fine-tunes the sentence encoder (multilingual-e5-small, MIT) on our intents, with a classification layer, then reports both frozen
exams. Build-time tool only (PyTorch is not shipped): the result is exported to ONNX by export_onnx.py and run by onnxruntime in the
engine. Prompt A1.

    <venv>/python tools/intent/finetune.py <export.json> <e5-small-pt dir> <out dir> [--final] [--epochs 5]

Without --final the model trains on the rows without the development split and reports dev, gold and gold2 (for choosing
settings). With --final it trains on every training row (what ships) and still reports the exams.
The word embeddings (the biggest part of the model) are frozen: the 21M transformer weights and the new layer are trained.
"""
import json, math, os, sys, time
import numpy as np
import torch
from torch import nn
from transformers import AutoModel, AutoTokenizer

args = [a for a in sys.argv[1:] if not a.startswith("--")]
export, mdir, out = args[:3]
FINAL = "--final" in sys.argv
EPOCHS = int(sys.argv[sys.argv.index("--epochs") + 1]) if "--epochs" in sys.argv else 5
torch.set_num_threads(max(4, (os.cpu_count() or 8) - 2))
torch.manual_seed(7); np.random.seed(7)

d = json.load(open(export, encoding="utf-8"))
classes = d["classes"]; idx = {c: i for i, c in enumerate(classes)}
rows = d["train"] if FINAL else d["fit"]
tok = AutoTokenizer.from_pretrained(mdir)
enc = AutoModel.from_pretrained(mdir)
for p in enc.embeddings.word_embeddings.parameters():
    p.requires_grad = False

class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.enc = enc
        self.drop = nn.Dropout(0.1)
        self.head = nn.Linear(enc.config.hidden_size, len(classes))
    def embed(self, batch):
        h = self.enc(**batch).last_hidden_state
        m = batch["attention_mask"].unsqueeze(-1).float()
        return (h * m).sum(1) / m.sum(1).clamp(min=1)
    def forward(self, batch):
        return self.head(self.drop(self.embed(batch)))

net = Net()
def encode(texts):
    return tok(["query: " + t for t in texts], padding=True, truncation=True, max_length=40, return_tensors="pt")

X = [r["t"] for r in rows]; Y = torch.tensor([idx[r["y"]] for r in rows]); W = torch.tensor([r["w"] for r in rows], dtype=torch.float32)
BATCH = 32
steps_per_epoch = math.ceil(len(X) / BATCH); total = steps_per_epoch * EPOCHS
enc_params = [p for p in net.enc.parameters() if p.requires_grad]
opt = torch.optim.AdamW([{"params": enc_params, "lr": float(os.environ.get("ENC_LR", "6e-5"))}, {"params": net.head.parameters(), "lr": float(os.environ.get("HEAD_LR", "2e-3"))}], weight_decay=0.01)
sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1.0, (s + 1) / (0.06 * total)) * max(0.0, (total - s) / total))
loss_fn = nn.CrossEntropyLoss(reduction="none", label_smoothing=0.05)

@torch.no_grad()
def logits_of(texts):
    net.eval(); outs = []
    for i in range(0, len(texts), 128):
        outs.append(net(encode(texts[i:i + 128])))
    return torch.cat(outs)

def fit_temperature(lg, y):
    t = torch.tensor(1.0, requires_grad=True); o = torch.optim.LBFGS([t], lr=0.1, max_iter=60)
    def closure():
        o.zero_grad(); l = nn.functional.cross_entropy(lg / t, y); l.backward(); return l
    o.step(closure); return float(t.detach().clamp(0.05, 20))

def score(name, lg, rowset, T, bars=(0.5, 0.6, 0.7, 0.9)):
    y = torch.tensor([idx[r["y"]] for r in rowset]); p = torch.softmax(lg / T, 1); conf, k = p.max(1)
    right = k == y; none = idx["none"]
    s = f"  {name:6s} raw {100*right.float().mean():5.1f}%"
    for b in bars:
        a = conf >= b
        nact = int(((y == none) & (k != none) & a).sum())
        s += f" | bar {b}: ans {100*a.float().mean():3.0f}% right {100*(right[a].float().mean() if a.any() else 1):5.1f}% none->act {nact}"
    print(s, flush=True)
    return float(right.float().mean())

t0 = time.time()
for ep in range(EPOCHS):
    net.train(); perm = torch.randperm(len(X)); tot = 0.0
    for i in range(0, len(X), BATCH):
        b = perm[i:i + BATCH]
        batch = encode([X[j] for j in b])
        loss = (loss_fn(net(batch), Y[b]) * W[b]).mean()
        opt.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0); opt.step(); sched.step(); tot += float(loss)
    print(f"epoch {ep + 1}/{EPOCHS}  loss {tot / steps_per_epoch:.4f}  {time.time() - t0:.0f}s", flush=True)
    if not FINAL or ep == EPOCHS - 1:
        dev_lg = logits_of([r["t"] for r in d["dev"]]); dev_y = torch.tensor([idx[r["y"]] for r in d["dev"]])
        T = fit_temperature(dev_lg, dev_y) if not FINAL else 1.0
        score("dev", dev_lg, d["dev"], T)
        for nm in ("gold", "gold2"):
            score(nm, logits_of([r["t"] for r in d[nm]]), d[nm], T)

os.makedirs(out, exist_ok=True)
# temperature from the development rows, when they were held out; with --final the earlier run's value is carried over
T = fit_temperature(logits_of([r["t"] for r in d["dev"]]), torch.tensor([idx[r["y"]] for r in d["dev"]])) if not FINAL else float(os.environ.get("FT_TEMPERATURE", "1.0"))
torch.save({"state": net.state_dict(), "classes": classes, "temperature": T}, os.path.join(out, "net.pt"))
tok.save_pretrained(out); enc.config.save_pretrained(out)
json.dump({"classes": classes, "temperature": T}, open(os.path.join(out, "meta.json"), "w"))
print("saved", out, "temperature", round(T, 3))

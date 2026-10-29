"""
Makes the fixture that apps/api/test/asr-features.test.ts compares the TypeScript front-end against: the model's own
TorchScript preprocessor run on a fixed synthetic signal (a formula, so TypeScript can build the identical samples).

    <venv>/python tools/asr/make_features_fixture.py <indic-conformer dir> <out json>
"""
import json, math, sys
import numpy as np
import torch

root, out = sys.argv[1:3]
pre = torch.jit.load(f"{root}/assets/preprocessor.ts", map_location="cpu")

def signal(n):
    t = np.arange(n, dtype=np.float64)
    x = 0.3 * np.sin(2 * math.pi * 220 * t / 16000) + 0.2 * np.sin(2 * math.pi * 1375 * t / 16000) * (1 + 0.5 * np.sin(2 * math.pi * 3 * t / 16000))
    x += 0.05 * np.sin(2 * math.pi * 3900 * t / 16000 + 0.7)
    return x.astype(np.float32)

fx = {}
for n in (16000, 23456):  # a whole second, and a length that does not divide by the hop
    x = torch.from_numpy(signal(n)).unsqueeze(0)
    feats, ln = pre(input_signal=x, length=torch.tensor([n]))
    f = feats[0].numpy()
    fx[str(n)] = {"frames": int(ln[0]), "shape": list(f.shape), "values": [round(float(v), 5) for v in f.flatten()]}
json.dump(fx, open(out, "w"))
print({k: v["shape"] for k, v in fx.items()})

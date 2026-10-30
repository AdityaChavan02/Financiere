"""
Checks the exported vits_rasa_13 graph against PyTorch (prompt D2). The model draws random noise; for this check every
random draw is replaced by zeros in BOTH runs, so the outputs are deterministic and must match. Several input lengths are
tried, because the export was traced on one short input and some branches depend on length.

    <venv-gpu>/python tools/tts/check_vits_onnx.py <model dir> <out dir>

Writes <out dir>/vits_rasa_13_zero_noise.onnx (a check-only graph, never shipped) and prints the largest difference per
length. A difference above 1e-3 at any length means the export is not trustworthy.
"""
import sys

import numpy as np
import onnxruntime as ort
import torch
from transformers import AutoModel

model_dir, out_dir = sys.argv[1], sys.argv[2]

# every random draw in the model becomes zeros, for this check only
_randn_like, _randn = torch.randn_like, torch.randn
torch.randn_like = lambda x, *a, **k: torch.zeros_like(x)
torch.randn = lambda *size, **k: torch.zeros(*size, dtype=k.get("dtype"), device=k.get("device"))

model = AutoModel.from_pretrained(model_dir, trust_remote_code=True).eval()


class Vits(torch.nn.Module):
    def __init__(self, inner):
        super().__init__()
        self.inner = inner

    def forward(self, input_ids, speaker_id, emotion_id):
        return self.inner(input_ids=input_ids, speaker_id=speaker_id, emotion_id=emotion_id, return_dict=False)[0]


wrapper = Vits(model).eval()
dummy = torch.tensor([[0, 27, 0, 30, 0, 28, 0, 11, 0]], dtype=torch.long)
path = f"{out_dir}/vits_rasa_13_zero_noise.onnx"
torch.onnx.export(
    wrapper,
    (dummy, torch.tensor([12]), torch.tensor([0])),
    path,
    input_names=["input_ids", "speaker_id", "emotion_id"],
    output_names=["waveform"],
    dynamic_axes={"input_ids": {1: "tokens"}, "waveform": {1: "samples"}},
    opset_version=17,
    dynamo=False,
)
session = ort.InferenceSession(path, providers=["CPUExecutionProvider"])

rng = np.random.default_rng(7)
worst = 0.0
for speaker, tokens in [(12, 9), (13, 40), (2, 120), (16, 300)]:
    # blanks (0) between characters, as the tokenizer writes them
    chars = rng.integers(1, 1200, size=tokens // 2)
    ids = np.zeros((1, 2 * len(chars) + 1), dtype=np.int64)
    ids[0, 1::2] = chars
    with torch.no_grad():
        ref = wrapper(torch.from_numpy(ids), torch.tensor([speaker]), torch.tensor([0])).numpy()
    got = session.run(None, {"input_ids": ids, "speaker_id": np.array([speaker], dtype=np.int64), "emotion_id": np.array([0], dtype=np.int64)})[0]
    same_len = ref.shape == got.shape
    diff = float(np.max(np.abs(ref - got))) if same_len else float("inf")
    worst = max(worst, diff)
    print(f"tokens {ids.shape[1]:4d} speaker {speaker:2d}: torch {ref.shape[-1]} samples, onnx {got.shape[-1]} samples, max diff {diff:.2e}")
print("worst difference", f"{worst:.2e}", "PASS" if worst < 1e-3 else "FAIL")

torch.randn_like, torch.randn = _randn_like, _randn

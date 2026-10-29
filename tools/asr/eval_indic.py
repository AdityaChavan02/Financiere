"""
Word and character error rates of IndicConformer (MIT) on FLEURS test speech (CC-BY 4.0), per language, by CTC decoding.

    python tools/asr/eval_indic.py <indic-conformer dir> <fleurs tsv> <fleurs audio folder> <lang code> [max utterances]

Build-time measurement only: the shipped app runs the same model on onnxruntime without Python. The model files are loaded
directly (not through transformers' remote code) so it keeps working across transformers versions.
"""
import json, os, re, sys, time, unicodedata
import numpy as np
import onnxruntime as ort
import soundfile as sf
import torch

root, tsv, audio, lang = sys.argv[1:5]
limit = int(sys.argv[5]) if len(sys.argv) > 5 else 100
A = os.path.join(root, "assets")
pre = torch.jit.load(os.path.join(A, "preprocessor.ts"), map_location="cpu")
opts = ort.SessionOptions(); opts.intra_op_num_threads = max(2, (os.cpu_count() or 4) // 2)
SUF = ".int8" if os.environ.get("INDIC_VARIANT") == "int8" else ""  # INDIC_VARIANT=int8 measures the 8-bit files (tools/asr/quantize_indic.py)
enc = ort.InferenceSession(os.path.join(A, f"encoder{SUF}.onnx"), opts, providers=["CPUExecutionProvider"])
ctc = ort.InferenceSession(os.path.join(A, f"ctc_decoder{SUF}.onnx"), opts, providers=["CPUExecutionProvider"])
vocab = json.load(open(os.path.join(A, "vocab.json"), encoding="utf-8"))
masks = json.load(open(os.path.join(A, "language_masks.json"), encoding="utf-8"))
BLANK = 256


def transcribe(wav):
    x = torch.from_numpy(wav).float().unsqueeze(0)
    feats, ln = pre(input_signal=x, length=torch.tensor([x.shape[-1]]))
    out, el = enc.run(["outputs", "encoded_lengths"], {"audio_signal": feats.numpy(), "length": ln.numpy()})
    lp = ctc.run(["logprobs"], {"encoder_output": out})[0][:, :, masks[lang]]
    idx = lp[0].argmax(-1)
    keep = [i for k, i in enumerate(idx) if (k == 0 or i != idx[k - 1]) and i != BLANK]
    return "".join(vocab[lang][i] for i in keep).replace("▁", " ").strip()


def norm(s):
    s = unicodedata.normalize("NFC", s.lower())
    # punctuation and symbols out; letters, combining marks (the vowel signs of Indian scripts), digits and spaces stay.
    # (A regex like [^\w\s] also deletes the vowel signs and chops words into pieces, which makes the error rate look lower
    # than it is: that was in this file until 29/10/2026 and made every Indian-script word error rate too optimistic.)
    s = "".join(" " if unicodedata.category(c)[0] in "PS" else c for c in s)
    s = "".join(c for c in s if unicodedata.category(c)[0] in "LMNZ" or c.isspace())
    return re.sub(r"\s+", " ", s).strip()


def edits(a, b):
    d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        p, d[0] = d[0], i
        for j, y in enumerate(b, 1):
            p, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, p + (x != y))
    return d[-1]


rows = [l.rstrip("\n").split("\t") for l in open(tsv, encoding="utf-8")][:limit]
we = wn = ce = cn = 0
t0 = time.time()
for r in rows:
    path = None
    for dp, _, fs in os.walk(audio):
        if r[1] in fs:
            path = os.path.join(dp, r[1]); break
    if not path:
        continue
    wav, sr = sf.read(path, dtype="float32")
    if sr != 16000:
        raise SystemExit(f"expected 16 kHz audio, got {sr}")
    ref = norm(r[3]); hyp = norm(transcribe(wav))
    we += edits(ref.split(), hyp.split()); wn += len(ref.split())
    ce += edits(ref.replace(" ", ""), hyp.replace(" ", "")); cn += len(ref.replace(" ", ""))
print(json.dumps({"lang": lang, "utterances": len(rows), "WER": round(100 * we / max(wn, 1), 1), "CER": round(100 * ce / max(cn, 1), 1), "seconds_per_utt": round((time.time() - t0) / max(len(rows), 1), 2)}))

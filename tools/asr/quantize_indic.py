"""
Shrinks IndicConformer's encoder and CTC decoder for the installer (prompt C1): weights to 8-bit with onnxruntime's dynamic
quantisation. Build-time tool only. Afterwards run tools/asr/eval_indic.py against the new folder and keep the 8-bit model only
for the languages whose word errors do not rise by more than 0.3 points.

    <venv>/python tools/asr/quantize_indic.py <indic-conformer dir> <out dir>

The out dir gets assets/{encoder,ctc_decoder}.int8.onnx plus copies of vocab.json, language_masks.json and preprocessor.ts, so
eval_indic.py can be pointed at it with INDIC_VARIANT=int8.
"""
import os, shutil, sys, time
from onnxruntime.quantization import QuantType, quantize_dynamic

src, out = [a for a in sys.argv[1:] if not a.startswith("--")][:2]
MATMUL_ONLY = "--matmul-only" in sys.argv  # quantise only the large matrix multiplications; the convolutions stay full precision
PER_CHANNEL = "--per-channel" in sys.argv
A = os.path.join(src, "assets"); O = os.path.join(out, "assets")
os.makedirs(O, exist_ok=True)
for f in ("vocab.json", "language_masks.json", "preprocessor.ts"):
    shutil.copy(os.path.join(A, f), os.path.join(O, f))
for name in ("encoder", "ctc_decoder"):
    t = time.time()
    quantize_dynamic(
        os.path.join(A, f"{name}.onnx"),
        os.path.join(O, f"{name}.int8.onnx"),
        weight_type=QuantType.QInt8,
        use_external_data_format=False,
        per_channel=PER_CHANNEL,
        **({"op_types_to_quantize": ["MatMul"]} if MATMUL_ONLY else {}),
    )
    print(name, "quantised in", round(time.time() - t), "s,", round(os.path.getsize(os.path.join(O, f"{name}.int8.onnx")) / 1e6), "MB", flush=True)

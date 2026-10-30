"""
Exports ai4bharat/vits_rasa_13 (CC-BY 4.0) to ONNX for onnxruntime-node (prompt D2). Build-time tool, run once per model
version; the ONNX file is not in git.

    <venv-gpu>/python tools/tts/export_vits_onnx.py <model dir> <out.onnx>

The model's own forward() draws its random noise inside the graph, so the exported graph does the same at run time (a
RandomNormal op). Text goes in as the tokenizer's ids (characters, with blanks between them); the speaker and the style
(emotion) are integers from the model card. Output: 24 kHz mono float waveform, shape [1, samples].
"""
import sys

import torch
from transformers import AutoModel

model_dir, out_path = sys.argv[1], sys.argv[2]
model = AutoModel.from_pretrained(model_dir, trust_remote_code=True).eval()


def strip_weight_norm(module):
    # weight norm is a training-time reparametrisation; ONNX wants the plain weights
    for m in module.modules():
        try:
            torch.nn.utils.remove_weight_norm(m)
        except (ValueError, AttributeError):
            pass


strip_weight_norm(model)


class Vits(torch.nn.Module):
    def __init__(self, inner):
        super().__init__()
        self.inner = inner

    def forward(self, input_ids, speaker_id, emotion_id):
        # return_dict=False gives a tuple; element 0 is the waveform
        return self.inner(input_ids=input_ids, speaker_id=speaker_id, emotion_id=emotion_id, return_dict=False)[0]


wrapper = Vits(model).eval()
dummy_ids = torch.tensor([[0, 27, 0, 30, 0, 28, 0, 11, 0]], dtype=torch.long)
dummy_speaker = torch.tensor([12], dtype=torch.long)  # MAR_F in the model card
dummy_emotion = torch.tensor([0], dtype=torch.long)  # ALEXA, the default style

with torch.no_grad():
    reference = wrapper(dummy_ids, dummy_speaker, dummy_emotion)
print("reference waveform", tuple(reference.shape), "sampling rate", model.config.sampling_rate)

torch.onnx.export(
    wrapper,
    (dummy_ids, dummy_speaker, dummy_emotion),
    out_path,
    input_names=["input_ids", "speaker_id", "emotion_id"],
    output_names=["waveform"],
    dynamic_axes={"input_ids": {1: "tokens"}, "waveform": {1: "samples"}},
    opset_version=17,
    dynamo=False,
)
print("wrote", out_path)

/**
 * The model packs the app can download at setup (option B). Every file here has its exact size and SHA-256, taken from
 * the verified local copies; the large files were also checked against the hashes Hugging Face publishes for them
 * (`X-Linked-ETag`, 30/10/2026). A pack with `files: null` cannot be installed yet, and says why.
 */
import type { Pack } from "./install.js";

const E5 = "https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/";
const MOONSHINE = "https://huggingface.co/onnx-community/moonshine-tiny-ONNX/resolve/main/";

export const PACKS: Pack[] = [
  {
    id: "decision-model",
    title: "Decision model encoder (multilingual-e5-small)",
    purpose: "Reads what a person asks for, in any language the app understands. Runs on this computer.",
    licence: "MIT (intfloat, ONNX copy by Xenova)",
    files: [
      { path: "Xenova/multilingual-e5-small/config.json", url: `${E5}config.json`, bytes: 658, sha256: "cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1" },
      { path: "Xenova/multilingual-e5-small/onnx/model_quantized.onnx", url: `${E5}onnx/model_quantized.onnx`, bytes: 118308185, sha256: "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193" },
      { path: "Xenova/multilingual-e5-small/special_tokens_map.json", url: `${E5}special_tokens_map.json`, bytes: 167, sha256: "d05497f1da52c5e09554c0cd874037a083e1dc1b9cfd48034d1c717f1afc07a7" },
      { path: "Xenova/multilingual-e5-small/tokenizer.json", url: `${E5}tokenizer.json`, bytes: 17082730, sha256: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39" },
      { path: "Xenova/multilingual-e5-small/tokenizer_config.json", url: `${E5}tokenizer_config.json`, bytes: 443, sha256: "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b" },
    ],
  },
  {
    id: "speech-english",
    title: "English speech to text (Moonshine tiny)",
    purpose: "Hears English requests. Runs on this computer.",
    licence: "MIT (Useful Sensors; ONNX copy by onnx-community)",
    files: [
      { path: "moonshine-tiny-onnx/config.json", url: `${MOONSHINE}config.json`, bytes: 921, sha256: "558e1e02069137c796ace1e50c48d8fe451f04a295929138e6bea885517f0edb" },
      { path: "moonshine-tiny-onnx/generation_config.json", url: `${MOONSHINE}generation_config.json`, bytes: 147, sha256: "f9b3f711b57be7def2e50a8942f64f36ee0a55fad5b84ff93a687b6c5bcc1d44" },
      { path: "moonshine-tiny-onnx/onnx/decoder_model_merged.onnx", url: `${MOONSHINE}onnx/decoder_model_merged.onnx`, bytes: 78227550, sha256: "4131cef00b62942e9cdef691101f2cc7dbbcd828d71eee8c6c46c28fd051d6cb" },
      { path: "moonshine-tiny-onnx/onnx/encoder_model.onnx", url: `${MOONSHINE}onnx/encoder_model.onnx`, bytes: 30882331, sha256: "cbbf580f703b2af2137e0f6d14cd87f31cc67bd858bfd8715403a9489982d1a5" },
      { path: "moonshine-tiny-onnx/preprocessor_config.json", url: `${MOONSHINE}preprocessor_config.json`, bytes: 128, sha256: "fa43a7017ef85cd1d0fba0d9aae77c8adb16990ae6f11115631f41ec5d8aa679" },
      { path: "moonshine-tiny-onnx/special_tokens_map.json", url: `${MOONSHINE}special_tokens_map.json`, bytes: 3, sha256: "ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356" },
      { path: "moonshine-tiny-onnx/tokenizer.json", url: `${MOONSHINE}tokenizer.json`, bytes: 3761754, sha256: "7b913404bdd039af4756783218af4440bc07fb7d6d8258d677e34f95b3ec416f" },
      { path: "moonshine-tiny-onnx/tokenizer_config.json", url: `${MOONSHINE}tokenizer_config.json`, bytes: 135735, sha256: "edaee394565d428ea98a663ae7209cdcfeefc5585c42d7a570ff7c986df2cd15" },
    ],
  },
  {
    id: "speech-indian",
    title: "Indian-language speech to text (IndicConformer, quantised)",
    purpose: "Hears Hindi, Marathi and the other languages the engine supports.",
    licence: "MIT (AI4Bharat model); the quantised files are our own conversion",
    files: null,
    unavailable: "Our quantised copy is not published anywhere yet. Hosting it is an owner decision (the original model is gated; the converted files would be ours).",
  },
  {
    id: "voices",
    title: "Reply voices (Kokoro-82M)",
    purpose: "Speaks replies in English and Hindi, when the person turns on Speak replies.",
    licence: "Apache-2.0 (model); voice credits in docs/third-party/LICENCES.md",
    files: null,
    unavailable: "The voice files' source is not yet confirmed on Hugging Face; they are not published in a pack yet.",
  },
];

export const findPack = (id: string): Pack | undefined => PACKS.find((p) => p.id === id);

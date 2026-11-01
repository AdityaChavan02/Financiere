"""
Translates the English training sentences into the other Indian languages with AI4Bharat's IndicTrans2 (MIT), on the GPU
(prompt B1). Build-time tool; the translations are extra TRAINING sentences, never an exam.

    <venv-gpu>/python tools/intent/translate.py <model dir> <in.json> <out dir> <lang,lang,...|all> [--beams 4] [--batch 24]

Each language gets <out dir>/<code>.json: a list of {text, intent, en}. A translation is kept only when it is in the right
script, is not empty, is not just the English copied back, and keeps the digits of the English sentence.
"""
import json, os, re, sys, time, unicodedata
import torch
from transformers import AutoModelForSeq2SeqLM, AutoTokenizer
from IndicTransToolkit.processor import IndicProcessor

args = [a for a in sys.argv[1:] if not a.startswith("--")]
model_dir, src_path, out_dir, langs = args[:4]
BEAMS = int(sys.argv[sys.argv.index("--beams") + 1]) if "--beams" in sys.argv else 4
BATCH = int(sys.argv[sys.argv.index("--batch") + 1]) if "--batch" in sys.argv else 24

# our language code -> IndicTrans2 code, and the Unicode script names its text must be written in
CODES = {
    "as": ("asm_Beng", ("BENGALI",)), "bn": ("ben_Beng", ("BENGALI",)), "brx": ("brx_Deva", ("DEVANAGARI",)), "doi": ("doi_Deva", ("DEVANAGARI",)),
    "gu": ("guj_Gujr", ("GUJARATI",)), "hi": ("hin_Deva", ("DEVANAGARI",)), "kn": ("kan_Knda", ("KANNADA",)), "kok": ("gom_Deva", ("DEVANAGARI",)),
    "ks": ("kas_Arab", ("ARABIC",)), "mai": ("mai_Deva", ("DEVANAGARI",)), "ml": ("mal_Mlym", ("MALAYALAM",)), "mni": ("mni_Mtei", ("MEETEI",)),
    "mr": ("mar_Deva", ("DEVANAGARI",)), "ne": ("npi_Deva", ("DEVANAGARI",)), "or": ("ory_Orya", ("ORIYA",)), "pa": ("pan_Guru", ("GURMUKHI",)),
    "sa": ("san_Deva", ("DEVANAGARI",)), "sat": ("sat_Olck", ("OL",)), "sd": ("snd_Arab", ("ARABIC",)), "ta": ("tam_Taml", ("TAMIL",)),
    "te": ("tel_Telu", ("TELUGU",)), "ur": ("urd_Arab", ("ARABIC",)),
}
wanted = list(CODES) if langs == "all" else langs.split(",")
rows = sorted(json.load(open(src_path, encoding="utf-8")), key=lambda r: len(r["text"]))  # similar lengths together: less padding, faster
os.makedirs(out_dir, exist_ok=True)

dev = "cuda" if torch.cuda.is_available() else "cpu"
print("device", dev, "sentences", len(rows), "languages", len(wanted), flush=True)
tok = AutoTokenizer.from_pretrained(model_dir, trust_remote_code=True)
model = AutoModelForSeq2SeqLM.from_pretrained(model_dir, trust_remote_code=True, torch_dtype=torch.float16 if dev == "cuda" else torch.float32).to(dev).eval()
ip = IndicProcessor(inference=True)

def in_script(text, names):
    letters = [c for c in text if unicodedata.category(c).startswith("L")]
    if not letters:
        return False
    ok = sum(1 for c in letters if any(n in unicodedata.name(c, "") for n in names))
    return ok / len(letters) >= 0.6

def digits(s): return re.sub(r"\D", "", s)

for code in wanted:
    tgt, names = CODES[code]
    path = os.path.join(out_dir, f"{code}.json")
    if os.path.exists(path):
        continue
    t0 = time.time(); kept = []; dropped = 0
    for i in range(0, len(rows), BATCH):
        chunk = rows[i:i + BATCH]
        batch = ip.preprocess_batch([r["text"] for r in chunk], src_lang="eng_Latn", tgt_lang=tgt)
        enc = tok(batch, truncation=True, padding="longest", max_length=128, return_tensors="pt").to(dev)
        with torch.no_grad():
            gen = model.generate(**enc, use_cache=True, min_length=0, max_length=128, num_beams=BEAMS, num_return_sequences=1)
        out = ip.postprocess_batch(tok.batch_decode(gen, skip_special_tokens=True, clean_up_tokenization_spaces=True), lang=tgt)
        for r, t in zip(chunk, out):
            t = t.strip()
            if (not t or t.lower() == r["text"].lower() or not in_script(t, names)
                    or digits(t) != digits(r["text"]) and re.search(r"\d", r["text"])):
                dropped += 1; continue
            kept.append({"text": t, "intent": r["intent"], "en": r["text"]})
    json.dump(kept, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"{code}: kept {len(kept)}, dropped {dropped}, {time.time() - t0:.0f}s", flush=True)

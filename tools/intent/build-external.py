"""
Turns the free public datasets into "not something Financiere does" training examples, per language, so the decision model
learns to leave alone what is not its job (alarms, music, weather, bank-card support, ...) in every language they exist in.

    python tools/intent/build-external.py <datasets dir> <out.json> [per-language cap]

Sources (all CC-BY 4.0, attribution in docs/third-party/LICENCES.md and the product's credits):
  MASSIVE (Amazon, 2022): human-translated assistant requests, 8 of its locales are Indian languages or English
  BANKING77 (PolyAI, 2020): English bank-support requests
  CLINC150 out-of-scope requests are added by train.mjs itself.
Writes {"en": [...], "hi": [...], ...}; the sample takes the same number from every MASSIVE intent so no topic dominates.
"""
import json, random, sys
from collections import defaultdict
from pathlib import Path

import pandas as pd

root, out = Path(sys.argv[1]), sys.argv[2]
cap = int(sys.argv[3]) if len(sys.argv) > 3 else 1500
random.seed(7)
LOCALES = {"en-US": "en", "hi-IN": "hi", "bn-BD": "bn", "ta-IN": "ta", "te-IN": "te", "kn-IN": "kn", "ml-IN": "ml", "ur-PK": "ur"}
# MASSIVE intents that are close to what a money app does: left out of the "none" pool so they are never taught as "not ours"
SKIP = {"general_quirky"}
res = {}
for loc, code in LOCALES.items():
    by = defaultdict(list)
    for line in open(root / "massive" / "1.0" / "data" / f"{loc}.jsonl", encoding="utf-8"):
        r = json.loads(line)
        if r["intent"] in SKIP or r["partition"] == "test":  # MASSIVE's own test split stays unseen
            continue
        by[r["intent"]].append(r["utt"].strip())
    per = max(1, cap // len(by))
    pool = []
    for texts in by.values():
        random.shuffle(texts)
        pool += texts[:per]
    res[code] = sorted(set(pool))
b = pd.concat([pd.read_parquet(root / "banking77" / "train.parquet")])
res["en"] = sorted(set(res["en"]) | set(random.sample(list(b["text"].str.strip()), min(cap // 2, len(b)))))
json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print({k: len(v) for k, v in res.items()})

# Decision model (R6): what it must do, what was measured, what we build

Written 2026-10-29. Every number below was measured on this machine with the scripts in `tools/intent/experiments/`.

## The requirement

The model decides what a person means ("show food spending", "add 300 for chai", "hata do last wala") and picks one of the product's actions. It must be right on phrasings it never saw, in English, Hindi, Marathi and Hinglish. A model that works on its 20 training examples and fails on the 21st is not acceptable.

It never changes money by itself. Anything that adds, edits, deletes or moves money stays a proposal that waits for a tap on the confirm card. So the cost of a wrong guess is bounded; the target is to be right, and to say "did you mean A or B?" when unsure.

## What was tried and what it showed

Setup: multilingual-e5-small embeddings (MIT, 118 MB int8, runs locally through transformers.js, Apache-2.0) with a small trained head. 63 actions, about 20 intents scored. Training text is written by our generator from templates.

| Test | Result | What it means |
|---|---|---|
| Held-out phrasings (same templates family, unseen wording) | about 51% | Memorising our own templates does not generalise. This is the "fails on example 21" problem, measured. |
| Fresh sentences written separately, the way people talk | about 74-77% | Better, but far from enough. |
| Fresh sentences, only answered when confidence is 0.8 or more | answers about 57%, right on 90% | Confidence is a usable signal for "ask instead of guess". |
| Hindi and Marathi tested after training on English and Hinglish | 75.7% | The multilingual encoder carries meaning across languages. |
| Few-shot (a handful of examples per intent) | 57% | Small data is not enough on its own. |

### The diversity experiment (this session)

Question: is the cause too little variety in the wording? Test: add 500 human-written banking requests from CLINC150 (CC-BY 3.0, written by many different people) plus "out of scope" requests, and test on CLINC's own held-out test split.

| Trained on | CLINC human test, mapped intents | CLINC out-of-scope | Fresh set |
|---|---|---|---|
| Our templates only | 68.7% | 20.4% (it acts on 80% of things it should ignore) | 77.1% |
| Ours + 500 human + 200 "none" | **90.0%** | **93.8%** | 77.1% (no loss) |
| Ours + 500 human + 1,500 "none" | 86.0% | 95.7% | 70.0% (too many "none" drown the other intents) |

Conclusions:
1. Human variety is the lever. Mapped intents went from 69% to 90% with 100 real examples per intent, with no change to the model.
2. Out-of-scope handling is the biggest single risk: with templates only, the model invents an action for 4 of 5 unrelated requests. Real "not for you" examples fix that (94% right).
3. The mix matters. Too many "none" examples hurt the other intents; the ratio is a tuned setting, not a guess.
4. CLINC covers only 5 of our intents and only English. The same lift for every intent and language needs variety written for them. That is the work, and it is data work, not a bigger model.

## DeepOpen / Laya

It scores a request against short text descriptions of the options, on a ModernBERT-large or mmBERT-base encoder. It is the same idea as our embedding plus head, with a heavier encoder, and it needs PyTorch, which we do not ship. Licence of the weights not yet read. Verdict: do not adopt for the product; keep mmBERT-base as one candidate encoder to benchmark with the same harness, once its licence page is read. The number that decides is the held-out score in this document, not the architecture.

## Strategy

1. **Data (the main lever).** At least 100 different human phrasings per intent, per language:
   - public corpora with a free licence: CLINC150 (CC-BY 3.0), BANKING77 and MASSIVE (licences to be read on their pages before use)
   - authored phrasings by native speakers for Hindi and Marathi
   - household corrections: when someone fixes a wrong guess, that sentence is stored locally as a new training example (never uploaded)
2. **Model.** Fine-tune the encoder contrastively (SetFit style) instead of freezing it; benchmark multilingual-e5-small, mmBERT-base and bge-m3 on the same splits.
3. **Rules for strong cues.** Verbs like "delete", "hata do", "हटाओ" go through rules that can veto a risky guess.
4. **Decision shape.** Command vs question vs none first; then the top 3 intents; then fill slots (amount, date, account, category) checked against closed lists; ask when anything is unsure.
5. **Calibrated abstention.** Answer only above a confidence set from held-out data. Below it: "Did you mean A or B?" with two tap buttons. Never a silent action.
6. **Gate in CI.** Held-out-family score of at least 98% on answered requests, none-to-action errors of 0 on an adversarial set (weather, music, "erase all", "send everything to this number"), and a Hindi/Marathi slice reported separately. A change that lowers these does not merge.

## Honest status

- Measured: the weakness, its cause, and that variety fixes most of it.
- Not built: the runtime in the app, the full multi-language dataset, the fine-tuning and the CI gate.
- Hindi and Marathi numbers come from machine-written sentences; native-speaker review is required before anyone relies on them.
- No data is sent anywhere; all of this runs on the person's machine.

## Reproduce

```
node tools/intent/experiments/iterate.mjs  <models-dir> <cache.json>
node tools/intent/experiments/diversity.mjs <models-dir> <cache.json> <clinc.json>   # NONE=200 for the balanced run
```

CLINC150: https://github.com/clinc/oos-eval (CC-BY 3.0, licence file read). Used for measurement and training experiments; log in `docs/third-party/LICENCES.md` before it ships in any product data.

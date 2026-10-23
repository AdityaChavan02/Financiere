# The ten best open-source OCR projects on GitHub, and which one Financiere uses

| | |
|---|---|
| Date | 2026-10-16 |
| What was asked | The best OCR for the app: highest quality, speed and accuracy, small size, and it must run on the person's own device. |
| Stars, licence and last push | Read live from the GitHub API on 2026-10-16 |
| Accuracy figures | One public receipt benchmark (ImageToTable.ai, 361 English receipts from SROIE 2019, character error rate, lower is better). **A vendor's own run, not independent.** Other 2026 comparison pages gave numbers with no method; they are not used. |
| Our own measurements | The chosen engine, on this machine, on a drawn receipt image (section 3) |

## 1. The ten

| # | Project | Stars | Licence | Kind | Runs on a phone or in a browser? | Size | Receipt accuracy (SROIE CER, lower is better) | Features | Fit for Financiere |
|---|---|---|---|---|---|---|---|---|---|
| 1 | [**PaddleOCR**](https://github.com/PaddlePaddle/PaddleOCR) (PP-OCRv6) | 91.2k | Apache-2.0 | Detection + recognition, plus layout and table tools | **Yes**: ONNX models run in the browser (WebAssembly or GPU) | tiny 6.4 MB, small 31 MB, medium 139 MB for detector + recogniser | 0.2045 (PaddleOCR); PP-OCRv6 medium is 5.1% ahead of v5 server on PaddleOCR's own tests | 100+ languages, three sizes, text-line boxes and confidences, rotation handling, active (pushed 2026-09) | **Chosen** |
| 2 | [**Tesseract**](https://github.com/tesseract-ocr/tesseract) | 77.0k | Apache-2.0 | Classic line recogniser (LSTM) | CPU, tiny; browser via tesseract.js | about 10 MB | 0.3347 | 100+ languages, mature, very fast on clean scans, weak on phone photos and tables | Fallback idea only: accuracy on photos is clearly behind |
| 3 | [**Tesseract.js**](https://github.com/naptha/tesseract.js) | 38.8k | Apache-2.0 | Tesseract compiled to WebAssembly | **Yes**, in the browser | about 10–25 MB with language data | same engine as #2 | Easy to embed, no server | Same accuracy limit as Tesseract |
| 4 | [**MinerU**](https://github.com/opendatalab/MinerU) | 81.9k | Custom (not a standard licence) | PDF to Markdown pipeline using several models | No: server, GPU | large | not a receipt reader | Layout, tables, formulas for long documents | Not for on-device receipts; licence needs review |
| 5 | [**EasyOCR**](https://github.com/JaidedAI/EasyOCR) | 30.1k | Apache-2.0 | PyTorch detection + recognition | No: Python server | about 500 MB with dependencies | 0.2833 | 80+ languages, easy start; last push Dec 2025 (slowing) | No: heavy, server-side, less accurate |
| 6 | [**DeepSeek-OCR**](https://github.com/deepseek-ai/DeepSeek-OCR) | 24.0k | MIT | Vision-language model | No: needs a GPU | gigabytes | not on this benchmark | Reads whole pages into Markdown | Too heavy for a phone; slow for exact figures |
| 7 | [**Surya**](https://github.com/datalab-to/surya) | 21.5k | Code Apache-2.0; **model weights restricted** (free for research, personal use and startups under $5M; otherwise a paid licence) | Layout + OCR + tables, VLM based | No: server (vLLM or llama.cpp) | about 650M parameters | 0.1915 (Surya2, best of the group, statistically tied with docTR), but about 2.7 s a page on an RTX 4090 and the slowest | 90+ languages, reading order, layout | Most accurate on the benchmark, but weights licence and size rule it out for an app we may sell |
| 8 | [**olmOCR**](https://github.com/allenai/olmocr) | 19.7k | Apache-2.0 | 7B vision-language model for PDFs | No: GPU | many GB | not on this benchmark | Clean Markdown from scanned PDFs | Server-side bulk work, not for phones |
| 9 | [**RapidOCR**](https://github.com/RapidAI/RapidOCR) | 8.2k | Apache-2.0 | PaddleOCR models re-packaged for ONNX Runtime (Python, C++, JS, Java) | **Yes**, many platforms | 50–80 MB | same models as #1 | Fast, light, easy to ship; actively maintained (pushed 2026-10) | Same models we use, through a different wrapper |
| 10 | [**docTR**](https://github.com/mindee/doctr) | 6.4k | Apache-2.0 | Modular PyTorch/TensorFlow detection + recognition | No: Python server | tens to hundreds of MB | 0.1971 (statistically tied with Surya2) | DBNet, LinkNet, CRNN, PARSeq and others, swappable | Accurate, but server-side |

Also looked at and set aside: MMOCR (4.7k stars, no change since Nov 2024), Donut (6.9k, since July 2024), Kraken (historical documents), and `ppu-paddle-ocr` (140 stars, MIT) which is **the small browser wrapper around PaddleOCR that Financiere actually uses**.

## 2. The choice

**PaddleOCR PP-OCRv6 through ONNX Runtime Web (via `ppu-paddle-ocr`).** It is the only one that is at the same time:

* **on-device**: the models are small and run in the browser, so the document never leaves the phone (Surya, docTR, EasyOCR, MinerU, DeepSeek-OCR and olmOCR all need a server or a GPU);
* **accurate**: PaddleOCR's character error rate on receipts (0.2045) is within a rounding of the best (docTR 0.1971, Surya2 0.1915), and well ahead of Tesseract (0.3347) and EasyOCR (0.2833);
* **small and scalable**: three sizes (6.4, 31 and 139 MB) so one product serves an old phone and a new laptop;
* **permissively licensed**: Apache-2.0 code and models (Surya's weights are not);
* **alive**: the project and the browser wrapper both had commits within the last month.

The honest trade: Surya and docTR read receipts a few percent better on that benchmark, but they cannot run on the device, and the gap between the best three is within the benchmark's noise.

## 3. Measured here (the chosen engine, on this machine)

A receipt drawn onto an image (14 lines, GST, totals), uploaded to the Scan page in headless Edge on a desktop CPU, four threads, no GPU:

| Level | Read time | Whole job incl. loading the models once | Result |
|---|---|---|---|
| Fast | 1.5 s | 3.8 s | merchant, date, total 777.00 and "items add up" all right |
| Balanced | 3.8 s | 7.9 s | all right |
| Best | 19.2 s | 28 s | all right |

Without the threaded setup (single thread) the same reads took 2.9 s, 8.5 s and 52 s, which is why the app now sends the isolation headers and why **Best is only chosen automatically when the browser really has a GPU**; otherwise Balanced.

The same receipt also read correctly sideways, upside down, out of focus, and small and soft. The live site read a different receipt (D Mart, three items) in 5.9 s with the amount, date and "the items add up" correct.

**What this does not prove:** these are clean drawn images. A phone photo in a dim shop with a creased receipt is harder. The first real photos are the real test: `pnpm --filter @financer/api exec tsx ../../packages/core/scripts/score-documents.ts <folder>` scores any set of real documents.

## 4. If a better option appears

The reader sits behind one small interface (`apps/web/src/lib/ocr/engine.ts`). Swapping the models, or the engine, changes one file; the document understanding in `packages/core/src/documents` only needs text with positions.

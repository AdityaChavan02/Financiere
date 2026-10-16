# Reading documents on the device: the engine, the privacy design, and what has and has not been measured

| | |
|---|---|
| Date | 2026-10-16 |
| Question | A person photographs a bill, receipt, policy, rent agreement, salary slip or statement. The app should read it, sort it, show what it found, and enter it only after confirmation. The reading must be as accurate as a local engine can be, and **the document must not leave the person's device**. |

## 1. What was chosen, and why

**PaddleOCR PP-OCRv6** (detection + recognition), run in the browser with **ONNX Runtime Web** inside a Web Worker, through the MIT-licensed `ppu-paddle-ocr` library.

| Option looked at | Verdict |
|---|---|
| **PaddleOCR PP-OCRv5 / v6** (ONNX, WebGPU or WebAssembly) | **Chosen.** The strongest open general-purpose text reader in the published comparisons we could find; small enough to run on a phone; Apache-2.0 models. PP-OCRv6 comes in three sizes, so one product can serve an old phone and a new laptop. |
| Tesseract.js (WebAssembly) | Mature and permissive, but its accuracy on photographed receipts is clearly behind the neural readers; kept as a fallback idea, not built. |
| Cloud OCR (Google, Azure, AWS) | Rejected outright: the document leaves the device. |
| A multimodal language model on the device | Too heavy for phones today, and slower and less predictable for exact figures. A model may later *check* a reading; it should not be the reader. |

**The three levels** (PaddleOCR's own published recognition scores; its in-house benchmark, not independent):

| Level | Files | Size | Recognition score | For |
|---|---|---|---|---|
| Fast (`tiny`) | PP-OCRv6 tiny det + rec | 6.4 MB | 73.5 | old phones, clear printed receipts |
| Balanced (`small`) | PP-OCRv6 small det + rec | 31 MB | 81.3 | most phones |
| Best (`medium`) | PP-OCRv6 medium det + rec | 139 MB | 83.2 (PP-OCRv5 server: 78.1) | laptops and recent phones with a GPU path |

The app picks one for the device (GPU path and memory), and the person can override it on the Scan page. The release notes put the medium model 5.1% ahead of PP-OCRv5-server on recognition and 4.6% on detection.

Sources: PaddleOCR PP-OCRv6 documentation and technical report (arXiv 2606.13108); the model mirror `huggingface.co/snowfluke/ppu-paddle-ocr-models` (Apache-2.0; file sizes read from its listing); `ppu-paddle-ocr` (MIT).

## 2. Privacy design (the part that matters most)

| Rule | How it is enforced |
|---|---|
| The photo is read on the device | OCR runs in a worker in the browser. There is no OCR endpoint on the server. |
| No third party is contacted | The WebAssembly runtime (`/ort`), the PDF worker (`/pdf`) and the models (`/models/ocr`) are served by the app itself. The reader's library would otherwise fetch its runtime from a public CDN; `ort-config.ts` points it at `/ort/` first, and the page's security policy (`connect-src 'self'`) would block a CDN request anyway, so a mistake fails closed. |
| Only confirmed details are saved | The server receives the **fields** the person confirmed, through the same endpoints as typing them in. The one helper route, `/api/scan/suggest`, is sent a payee, an amount, a date and a card's last four digits, and answers with the account, category and any matching payment. |
| The image is kept only if asked | "Keep the photo with the record" is off by default (on only for a document that has nothing else to become). When on, it is stored encrypted like every other attachment. |
| Identity documents are never read | The classifier recognises an Aadhaar, PAN, passport or licence and the reader for it returns nothing; the document can only be filed. |
| Models are installed once per install | `pnpm --filter @financer/web ocr:models` downloads them, checking each file's size and SHA-256 against the source's published values. Installed on this install on 2026-10-16. |

## 3. How a document becomes records

`packages/core/src/documents/`: pure, tested code. Reading is text in, structured fields out; the OCR engine only supplies the text and where it sits on the page.

1. **Lines.** The engine returns pieces of text with boxes; `assembleLines` clusters them into rows (so *name … amount* stay together) and keeps the columns.
2. **Classify.** Weighted keyword groups plus the shape of the page (priced lines, dated rows with amounts). Each decision carries its reasons, and the runner-up kinds are kept so a person can correct it in one tap; the same page is then read again as that kind.
3. **Extract**, by kind:
   * receipt / invoice / payment screenshot: merchant, date, total, subtotal, tax, discount, items, payment mode, card last four, GSTIN, reference;
   * bill: biller, category, due date, amount, minimum due (cards), period, whether it is already paid;
   * policy: insurer, number, holder, kind, cover, premium and how often, start, end, next due, nominee;
   * rent agreement: parties, premises, rent, deposit, maintenance, start, term, end, lock-in, yearly increase, rent day;
   * salary slip: employer, month, earnings, deductions, gross, net;
   * statement: rows, through the existing statement reader, then the normal import (with duplicate and pending handling).
4. **Tally.** A receipt must add up (items, or subtotal plus tax, less discount, against the total, within a rupee); a salary slip must satisfy gross − deductions = net. A document that does not tally is shown with a plain caution naming the sum that fails, never silently accepted.
5. **Suggest.** The server proposes the account (card digits, cash, recent use), the category (the household's own rules, then what it has used for that payee), and any payment already in the books.
6. **Confirm.** The person sees the draft as a form beside the photo, edits anything, and confirms. A receipt for a payment that is already recorded is **attached to it**, not added again, so nothing is counted twice and the numbers tally.

## 4. What has been measured, and what has not

**Measured (a regression guard, not a benchmark of real life).** A labelled sample set of 19 documents written as OCR would return them, including damaged digits (`223.0O`, `09-lO-2026`), a UPI screenshot, an invoice with a discount, a receipt that does not add up and a payslip that does not tally:

* classification: 19 of 19;
* receipts: 46 of 46 labelled fields (merchant, date, total, tax, item count, payment mode, card digits, tally);
* bills, policies, rent agreement and payslips: 48 of 48 labelled fields.

These are 100% **because the failures the samples exposed were fixed** (a lease term read from "aged 58 years", a payslip total read from the wrong column, item names cut at a serial number, a bare "Cash" line). A score of 100% on a set the authors wrote says the readers handle those shapes; it says nothing about the shapes nobody thought of.

**Not measured, and the honest limit.** The samples were written by the same people who wrote the readers, so they overstate real accuracy. The figures that decide whether this works in life are (a) the engine's character accuracy on a photograph taken in poor light, and (b) the extractors' hit rate on real documents from real shops, insurers and landlords. Neither can be known until real documents are tried. The way to learn it: keep a folder of 50 real documents (with the owner's consent and personal details blurred), run them through `understandDocument`, and add each failure to `fixtures.*.ts` with its expected values. The test then scores every change against all of them.

**Verified end to end (2026-10-16).** With the models installed, a receipt image drawn onto a canvas and uploaded to the Scan page was read by the real on-device reader and came out right (merchant, date, total, "the items add up") when clean, sideways, upside down, out of focus, and small and soft; the live site did the same for a second receipt in 5.9 s. Speeds and the comparison with the other engines are in `OCR-ENGINE-COMPARISON.md`. These are drawn images, not phone photos in a dim shop: real photos are still the test that matters.

## 5. Installing the models

```bash
pnpm --filter @financer/web ocr:models          # all three levels (about 176 MB in total)
pnpm --filter @financer/web ocr:models small    # or one level
```

Files go to `apps/web/public/models/ocr/<level>/` (`det.ort`, `rec.ort`, `dict.txt`) with a `manifest.json`; they are served by the web container, cached by the browser for 30 days, and kept out of git. Rebuild the web image to include them.

## 6. Limits to tell people

* A blurred, curved or badly lit photo is read badly. The page says so ("hard to read, check every figure") instead of guessing.
* Photos taken sideways are tried upright, turned 90, 270 and 180 degrees, and the clearest reading is kept.
* Handwriting is not supported.
* Languages: the default dictionaries cover English and the common scripts; Hindi (Devanagari) bills need the Devanagari model, which is not yet wired in.
* A scanned PDF is drawn page by page and read like a photo; a PDF with a text layer is read exactly, without OCR.

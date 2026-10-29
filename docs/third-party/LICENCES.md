# Third-party licence register

Rule: everything built or bundled into Financiere must be free to use, sell and bundle. Allowed: MIT, Apache-2.0, BSD, ISC, CC0, public domain, CC-BY (with the attribution shown), OFL fonts, our own work. Not allowed: GPL, AGPL, CC-BY-NC, "research only", paid or metered services, or anything whose licence was not read on its own page.

An item goes in this table **before** it is added to the product, with the page the licence was read on. "Status" is one of: **in product** (already shipped or bundled), **chosen** (will be used, licence read), **candidate** (not yet added; read the licence again on the day it is added), **excluded** (must not be used, and why).

This is engineering research for the owner's lawyer, not legal advice. A lawyer confirms the list before the product is sold.

| Item | Used for | Licence | Status | Notes |
|------|----------|---------|--------|-------|
| Wikidata (public data) | Brand and merchant names | CC0 | in product | `data/merchants/wikidata-india-consumer.json`, fetched with `tools/merchants/fetch-wikidata.mjs` |
| Brands we typed ourselves | Merchant dictionary | Own work | in product | A brand is added only after its own page was read; never from memory |
| `@e965/xlsx` | Reading Excel statements | Apache-2.0 | in product | Re-check the exact fork licence at release |
| sherpa-onnx | Speech runtime (Node, Rust, WASM) | Apache-2.0 | candidate | Voice, step R5 |
| Silero VAD | Voice activity detection | MIT | candidate | Voice, step R5 |
| Moonshine (streaming) | English speech to text | MIT | candidate | Voice, step R5 |
| Whisper large-v3-turbo | Multilingual speech to text | MIT | candidate | Voice, step R5 |
| AI4Bharat IndicConformer 600M | Indian-language speech to text | MIT | candidate | Voice, languages step R7 |
| Kokoro-82M | English voice out | Apache-2.0 | candidate | Voice, step R7 |
| Indic Parler-TTS | Indian-language voice out | Apache-2.0 | candidate | Voice, step R7; check the training data statement |
| Chatterbox | Voice out | MIT | candidate | Voice, step R7 |
| ModernBERT, DeBERTa-v3, mmBERT, e5, bge-m3, IndicBERTv2, SetFit, fastText | Decision model backbones | MIT or Apache-2.0 | candidate | Chosen only after a benchmark on our own data |
| DeepOpen / Laya | Decision model SDK | Apache-2.0 | candidate | Python/PyTorch; published scores are not proof for our data |
| Fish Audio weights | Voice | not commercially free | excluded | |
| F5-TTS weights | Voice | not commercially free | excluded | |
| MMS | Speech | CC-BY-NC | excluded | Non-commercial |
| Seamless | Speech | CC-BY-NC | excluded | Non-commercial |
| PyMuPDF | PDF reading | AGPL | excluded | |
| IndicF5 | Indian voice out | lineage unclear | excluded | Until the lineage is clear |
| Piper (current) | Voice out | GPL | excluded | |
| TEN VAD | Voice activity | extra conditions | excluded | |
| JEV | Voice | hosted service | excluded | |
| Any cloud AI service | Optional assistant | metered | deferred | Kept in the plan only; never on by default |

Every row marked **candidate** or **chosen** needs, on the day it is added: the link to the page the licence was read on, the version, and a line saying whether attribution must be shown in the product.

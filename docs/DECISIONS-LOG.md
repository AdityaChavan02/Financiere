# Decisions log

Each decision the owner made, with the date, so the reason is not lost.

## 30/10/2026: model downloads at setup (option B)

Models are not shipped in the installer. On first setup, the app asks the person, in Settings, whether to download the speech and language models. Each file is checked against a SHA-256 published with the release before use. Nothing is downloaded without that consent; the offline pack (option C) stays as a fallback. Sources: the public Hugging Face files listed in `docs/third-party/LICENCES.md`.

## 30/10/2026: development downloads go to D:

Any model or dataset download for development goes to `D:\HARDDRIVE\WORK\`. Temporary download and conversion files are removed once nothing uses them.

## 30/10/2026: move to D:

The models folder (`Financiere-models`) and then the repository are copied to `D:\HARDDRIVE\WORK\`, verified by file count and bytes, and the old paths are replaced by junctions so the tools keep working.

## 30/10/2026: old installer and stale build removed

The 0.2.7 installer and its stale build folder, which held the GPL sherpa copies, were deleted with the owner's approval.

## 30/10/2026: move of the models folder completed

`Financiere-models` (82,972 files, 23.354 GB) now lives at `D:\HARDDRIVE\WORK\Financiere-models` (a Seagate USB drive). The original on C: was deleted after the owner's yes, and a junction at `C:\Users\Aditya\Desktop\Financiere-models` points to the copy, so every tool and test path still works. Caveat: the models only load while the USB drive is connected. The one file that changed after the copy (`intent-embeddings.json`) was brought up to date and matches by SHA-256.

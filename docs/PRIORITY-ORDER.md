# Priority order for everything still open (fixed 30/10/2026)

Rule for the order: money correctness first, then what the owner needs to sell, then reach (languages, speech), then packaging last. Items that need the owner, a download, a second machine, a CA or CFA, or an installer are marked and are not skipped silently: they wait at the end of their series.

| Rank | Series | Why here |
|---|---|---|
| 0 | Verify stale rows (A2 to A5, I1) | The tracker must be true before it is used |
| 1 | G-P1b import gaps | Statements must add up; one real money bug (I-028) was found here |
| 2 | G-P2 categorisation, G-P4 money core | Whether a rupee is counted right and where |
| 3 | G-P3 insights, G-P5 platform | Built behind flags where a CA must sign off |
| 4 | A1, A6, B2 | Intent accuracy and per-language gates |
| 5 | F1, F2, H-R4, H-R9, H-R10 | Every screen in every language; recipes; family |
| 6 | E3, E4, I2, K1 to K3, C-series software that needs no download | Speed, size, licence scan, tidy |
| 7 | C and D that need downloads or recordings; B3, B4 | Wait for the owner's explicit yes |
| 8 | E1 rebuild and installer (--no-publish), G-P0 release-build tests, H-R13, I1.1 | Last, as the owner said: bundle at the end |
| 9 | R1 release | Only when the owner says "release" |

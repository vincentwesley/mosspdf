# Big roadmap after v3 (draft, 2026-12-04)

Ranked by user value against effort, keeping MossPDF's rules: everything runs on the device, nothing is uploaded, free licences only, and the page seals itself after loading.

| # | Milestone | What users get | Effort | Main risk |
|---|---|---|---|---|
| v3.1 | **See and sort pages** (docs/V3.1-PLAN.md) | Click a page for a big zoomable view; smooth drag with several pages at once; Move to N | M | none, in progress |
| v3.2 | **Reader and annotator** (built 2026-12-23, D41) | Open a PDF to read: search, outline, highlight, notes, ink, saved as real PDF annotations | M–L | keep to annotation types that show the same in other apps |
| v3.3 | **Phone scan** (built 2026-12-23 as Scan to PDF, D42; no OpenCV needed) | Camera → find the page edges → straighten → clean up → multi-page PDF → optional OCR | L | OpenCV.js is a few MB: load it only when Scan is used, like the OCR languages |
| v3.4 | **Save back to the same file** (built 2026-12-23, D44) + small wins | Chromium: Save overwrites the opened file (download fallback elsewhere); Bates numbers across files (built 2026-12-23, D45, docs/bates-plan.md); better table detection in PDF → Excel (built 2026-12-23, D47) | S | Chromium only |
| v4.0 | **Word, HTML, EPUB → PDF** (built 2026-12-23 as Document to PDF, D43: Word .docx, HTML, Markdown, text, EPUB) | The most-wanted missing conversion. Stage 1: HTML/EPUB. Stage 2: DOCX via a DOCX→HTML parser | L | layout fidelity; full LibreOffice WASM (150 MB+) is too heavy, skip it |
| v4.1 | **Check signatures** (built 2026-12-23, D46) | Opens a signed PDF and says whether it changed after signing, and who signed | S–M | security review done 2026-12-24 (D46) |
| v4.2 | **On-device translate** (built 2026-12-23 as Convert → Translated, D48) | Side-by-side translation using Chrome's built-in Translator (desktop Chrome only, hidden elsewhere) | M | Chrome downloads its own model; seal and privacy wording need care |
| later | **UI languages** (plan: UI-LANGUAGES-PLAN.md) | Interface in other languages, loaded on demand | M | owner decision (ROADMAP) |
| later | **Edit existing text in place** (plan: EDIT-TEXT-PLAN.md) | Change words in the PDF itself, where the font allows | XL | embedded fonts often lack the needed letters, so only a limited version |

Not doing: PDF/A (no free in-browser engine), chat/summarise (heavy hardware, Chrome only), WebGPU/WebCodecs (no PDF use), certificate signing before verification is shipped.

## Owner decision (2026-12-04)
Build all of them, in this order: v3.1 see and sort pages → reader and annotator → phone scan → Word/HTML/EPUB to PDF → smaller wins bundle (save back to the same file, check signatures, Bates numbers, on-device translate). Later: UI languages, edit text in place.

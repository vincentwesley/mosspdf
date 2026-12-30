# Plan: edit the text that is already in a PDF (2026-12-24)

**Built on 31 December 2026 (D55), all five steps.** What follows is the plan as written; D55 says what came out differently. Still open from it: Arabic, Hebrew, Tamil and Hindi stay read-only (no text shaping), and no Word or InDesign file was at hand to try.

## Why only a limited version is honest
A PDF doesn't hold paragraphs. It holds "draw these glyphs, in this font, at this point". Two facts decide everything:
- **Fonts are usually cut down.** The file carries only the letters it uses. An invoice with no "Q" has no "Q" to draw.
- **Nothing flows.** Make a word longer and the words after it don't move.

## What it will do
Click a line of text, change it, and MossPDF redraws that line:
- **Same font** when it has every letter needed. The result looks untouched.
- **A close match** when it hasn't: Helvetica, Times or Courier by the font's own flags, or Noto Sans for other alphabets. MossPDF says so before saving: "This file's font has no Q, so this line will use a similar font."
- **One line at a time.** A longer line keeps its start, end or middle in place (your choice) and can be squeezed by up to 5%. If it would run into the next text or off the page, it says so.
- **Real removal.** The old words leave the file; they are not painted over. (It is still not Redact: earlier copies, attachments and hidden text elsewhere aren't searched. The page links to Redact.)

## What it won't do
| Case | What the user sees |
|---|---|
| Scanned pages | "This page is a picture. Run OCR first, or cover it with Edit PDF." |
| Reflowing a paragraph | Not offered. Each line is its own box. |
| Text drawn as shapes, or Type 3 fonts | The line can't be picked, with the reason. |
| Fonts with no way back to letters (no ToUnicode, custom codes) | Read-only: MossPDF can't know what the codes mean. |
| Joined scripts (Arabic, Tamil, Hindi) | Read-only at first. They need text shaping (HarfBuzz, MIT, about 1 MB). |
| Vertical text, text along a curve | Read-only. |
| Signed PDFs | The usual warning first: any change breaks the signature. |
| A file whose permissions forbid changes | Refused, as in the other tools (D13). |

## Engine
Licences and sizes checked on npm, 24 Dec:

| Choice | Licence | Verdict |
|---|---|---|
| **Our own content-stream editor on pdf-lib** | MIT, already here | **Start here.** Read the page's operators, keep each byte range, replace only the chosen `Tj`/`TJ`. Everything else in the file stays byte for byte. No new download. |
| PDFium compiled to WebAssembly (`@embedpdf/pdfium` 2.15) | wrapper MIT, PDFium BSD-3 and Apache-2.0 | The fallback. It can set the text of a text object, but writes the whole page out again and adds several MB (the package is 7.5 MB unpacked): over today's budget, so it would load on this page only, like OCR. |
| MuPDF (`mupdf` 1.28) | AGPL-3.0 | **No.** It would force its licence on MossPDF. |

New code for the first choice: a tokenizer for content streams (strings, hex strings, arrays, inline images, `q`/`Q`, `cm`, text state), a font reader (`Encoding`, `Differences`, `ToUnicode`, widths, which glyphs the subset has), and the replacement. pdf.js already gives the positions for the click (`core/textpos.ts`).

Text inside a form XObject that several pages share needs a copy of that XObject first, or the change shows on every page.

## Safety for the file
- Work on a copy, as everywhere. The preview is drawn from the **saved bytes**, not from what we meant to save.
- After saving, read the page again and compare: the changed line reads as typed, and every other line has the same text and position. If not, stop and keep the original.
- A content stream is untrusted input: cap its size, its nesting and the number of operators, and run it in the ops worker.

## Steps
1. **Tokenizer** that reads and writes a stream back byte for byte, tested on the whole corpus. Useful alone. (M)
2. **Fonts:** which letters can this font draw? Shown read-only first: hover a line to see "editable" or why not. (L)
3. **Replace in the same font.** (M)
4. **Close-match fonts, squeeze, alignment.** (M)
5. **Undo and several edits,** in Edit PDF as a new mode, not a new tool: there is little room for another row on the home page. (M)

Stop after step 2 and look at real files: if fewer than about half the lines in ordinary PDFs turn out editable, say so and leave it there.

## Tests
- **Round trip:** every corpus page through the tokenizer gives the same bytes; the same for random streams (property test, as with the DER reader).
- **Fuzzing:** cut-off strings, unbalanced `q`, inline images that contain `EI`, million-operator pages. Never a hang, never a read past the end.
- **Replace:** Word, LibreOffice, Chrome and LaTeX files (made for the corpus, no one's real documents). qpdf's check passes, pdf.js reads the new words, and pictures of the page differ only inside the changed line.
- **Removal:** the old words are not in the saved file, compressed streams included.
- **Browser:** mouse, keyboard only, and 320 px; the font notice; each "can't edit" reason.

# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]
- **Merge, Split and Pages keep what belongs to a page:** the links of a contents list made by LaTeX and other programs still go to their page (they went nowhere), and hidden layers stay hidden (everything showed at once). Pages per sheet keeps hidden layers hidden too.
- **Flatten and Fill forms** leave out fields that the form hides, and draw every answer in its own place and size; a page that stands in the file twice keeps its answers both times. Notes that were saved without a picture of themselves are named instead of "nothing to flatten".
- **Pages per sheet** shows form answers that were saved without a look of their own; they came out empty.
- **Search many PDFs (new):** choose a folder and find a word or a phrase in every PDF in it, and in the folders inside it. Each place shows its page and the words around it; a click opens the file there, with the words already found. You can type while it is still reading. It lists the files it couldn't search (a password, a scan, damage), and the results save as a table for a spreadsheet. Works in Chrome, Edge, Firefox and Safari; you can also drop a folder on the page.
- **Change the text that is already in a PDF:** in Edit PDF, click a line and type. The page itself shows the change as you type, in the file's own font, size and colour. If the font has no such letter, a similar one is used and MossPDF says which letter was missing. Amounts in a column stay right-aligned, titles stay centred, justified lines keep both ends, and the rest of a sentence moves along. The old words leave the file instead of being covered. Undo, Redo and Put back work on each line. Lines don't wrap, and words in a scan can't be changed: it says so, and offers White-out and Add text.
- **A tidier home page:** the six popular tools are cards and the list below holds the others, so nothing appears twice; the groups end level on a computer; Pages, Convert, Password and My workflows no longer share one icon. The page is shorter: 2,600 to 2,280 px at 1280 wide, 3,367 to 3,091 px at 390.
- **Fill in a printed form that has no fields:** Fill forms now looks at the page itself, scanned or not, finds the lines, table cells, letter boxes and tick boxes, names them from the words beside them and lets you type into them, on the page or in the list. The saved copy keeps the empty places so you can go on later, or, flattened, holds just your answers. It says how many places it found, and points to Edit PDF for one it missed and to Sign for the signature.
- **Try with a sample:** every tool that takes a file has a button that opens a made-up one that suits it: a bank letter to redact or convert, two versions to compare, a form to fill in, a scan to read, a damaged file to repair, a photo with a place in it to clean. They are drawn on your device, so nothing is downloaded. It replaces the three nearly blank pages of the old sample.
- The small picture of page 1 beside the file's name shows on every tool page; on some it stayed an empty white box.
- **More room for the page:** in Read and annotate, Edit, Redact, Sign, Create form and Clean a photo, the heading and the file card fold into one slim bar once a file is open, and the page takes the rest of the screen. The options stand beside it on a computer; on a phone they are one tap away under Options.
- **Merge and Bookmarks:** a file name or bookmark with a bracket in it, such as "Step 1) Setup", no longer damages the contents list. Bookmarks keep their exact place on the page, their web links and which ones are folded.
- **Document to PDF:** Word files keep their clause numbers (1.1, (a), Schedule 2), footnotes, text boxes, tick boxes, moved text and everything inside table cells; table rows longer than a page no longer lose their end; wide tables keep every column; line breaks stay; saved web pages with a form aren't empty; old text files and pages in other encodings show the right letters; Markdown lists go on counting.
- **Pages per sheet** keeps form answers, notes and stamps. **Page numbers and Stamp** no longer mark both copies of a duplicated page.
- **Redact and search** find text typed with curly quotes, non-breaking spaces and hyphens.
- **Very long files:** splitting into single pages is up to 40 times faster, and two files of thousands of pages can be interleaved.
- **File names** in Thai, Tamil, Hindi and every other script stay whole, and "Download all" never drops a file with the same name.
- **Convert and Compare:** landscape pages that a printer or scanner stored turned now give whole lines and table rows in Word, Excel, text and Markdown, and Compare marks the right places; large pictures are no longer left out of Word files; card and account numbers keep all their digits in Excel.
- **More files open:** details with a wrongly written date, forms with an empty formatted field, wide panorama photos, and pictures some scanners save.
- **Page not found:** a mistyped address now says so, with links to the common tools, instead of quietly opening the home page.
- **Help for the newer tools:** the help page explains Read and annotate, Scan to PDF, Document to PDF, Save to the same file, Bates numbers, Check signatures and Translate, and each tool's page links straight to its part. Bates numbers and Translate have their own pages.
- **Check signatures is stricter:** a file with something hidden in the unsigned part is "not valid" instead of "unchanged", and the reason, place and date shown always come from the version that was signed.
- **Big files:** Repair needs about a third of the memory it did, and half the time. Password and the other steps that rewrite a whole file gain from the same change.
- **Small screens and no dragging:** the reader fits a 320 px wide screen, and a scan corner can be moved by tapping it and then tapping its place.
- **Translate** (D48, in Convert, desktop Chrome and Edge): turn a PDF's text into another of 39 languages with Chrome's own built-in translator, on your device, as a Word file or plain text. MossPDF guesses the PDF's language when Chrome can tell. The first time you use a pair of languages, Chrome may download that language pack itself; MossPDF sends nothing. Other browsers don't show the option.
- **PDF to Excel finds tables better** (D47): two tables on one page keep their own columns instead of sharing one set, and a description that wraps onto a second line inside its cell stays in that cell instead of becoming a half-empty row.
- **Check signatures** (new tool, D46): open a digitally signed PDF to see each signature, who its certificate names, when it was signed, and whether the file changed afterwards. If more was added after signing, save the exact version that was signed. RSA, RSA-PSS and ECDSA, checked on your device; a plain-text report to keep. MossPDF says plainly that it can't vouch for who a certificate belongs to.
- **Bates numbers** (D45, in Page numbers and headers): choose "Bates numbers", type a prefix (and a suffix if you like), pick the digits and the first number. With several PDFs the numbers carry on from one file to the next (ABC000001 to ABC000057 across three files). Optionally name each file by its range and get an index (.csv) of which file got which numbers. A locked or broken file holds the run, so the numbers never skip.
- **Save to the same file** (D44, Chrome and Edge): after a tool turns one PDF into one PDF, **Save to <name>** replaces the file you opened, after the browser asks. Undo in the message puts the old contents back. Elsewhere, Download works as before.
- **Document to PDF** (new tool, D43): choose a Word document (.docx), an HTML page, a Markdown or text file, or an EPUB ebook (without DRM), or paste Markdown, and get a PDF with real, searchable text, headings as bookmarks, clickable links, lists, tables, code and pictures. A4 or Letter, three text sizes. Nothing in the file runs, and nothing is uploaded.
- **Scan to PDF** (new tool, D42): take photos of paper pages with your phone (or add photos), and MossPDF finds each page's edges, straightens it and evens out the light. Drag a corner, or use the arrow keys, if it's off; turn a page; pick grey, black and white or colour; save one PDF (A4, Letter or the page's own shape). OCR is offered next to make it searchable. Nothing is uploaded.
- **Read and annotate** (new tool, D41): open a PDF to read it here. Find words (Enter for the next match), jump through its contents list, go to a page; highlight, underline or strike through text by dragging over it (the mark follows the words), mark one or all search matches, pin notes and draw with a pen, in four colours, with Undo and Redo. Save writes them as real PDF comments with their own look, so Acrobat, Preview, Chrome and other apps list, show and edit them; nothing on the pages changes. Notes already in the file are listed with a Show button. Everything stays on your device.
- **IFC to PDF** (CAD & BIM): open an IFC model (IFC2x3, IFC4, IFC4.3) and get a floor plan of each storey, cut at the height you choose, with room names and areas, plus a summary page of storeys, elements and rooms. Runs on your device; the reader (web-ifc, MPL-2.0) loads only on this page. Large models lay out quickly: a 61 MB, 24-storey test model goes from file to a 95-page PDF in about 15 seconds.

v3.1: page viewer, drag sorting, thumbnail sizes, and a design pass.
- **Page viewer:** open any page large, zoom, step through with the arrow keys, thumbnail strip.
- **Sorting:** drag pages and files with a lifted card and a gap where they'll land; select several and move them together; Move to… a position; Duplicate, Reverse order, Reset order; all undoable.
- **Thumbnails:** S, M or L (remembered), sharper renders when idle, cached while the tab is open.
- **Page cards:** four large buttons (drag, rotate, delete, More); View large, Rotate left and the moves are in the More menu. Two cards a row on phones.
- **Page toolbar:** grouped buttons; the moves, Duplicate and Delete appear in a bar that stays in view once pages are selected, with Clear selection.
- **Calmer pages:** the file tray is one line when every file is in use; files that can't be opened get a warning icon and a red edge; even suggestion buttons on phones; small text follows one type scale.
- **Home:** six popular tools (Merge, Compress, Split, Convert, Sign, Edit) as large cards above the full list; the full list sits in one panel per group with tinted icons; suggestions for a loaded file are cards that say why; the drop zone has an upload mark, the sample PDF as a second button, and lights up while you drag files over the page.
- **Tool pages:** a ticked header and the size change as a tag when a result is ready; "Continue with" tools in an even grid; a striped bar while a job runs; errors in a red-edged box. Motion stays off with reduced motion.
- Fixes: blank page thumbnails in Safari on iPhone when the grid starts low on the page; viewer keys stop working after reaching the first or last page.
- Saved settings, signatures and workflows from earlier versions keep working (a test checks every storage key).

## [3.0.0] - 2026-12-04

v3: simpler, file-first, calmer (D40).
- **File-first workbench:** drop a PDF anywhere and the home page suggests the tools that fit it (forms, locked, scanned, large). Each result becomes your working file, with Undo, a step history, size before and after, and "Continue with" that keeps the same file. Steps you chain can be saved as a workflow.
- **Fewer, clearer tools (36 to 26, in 6 groups):** one **Convert PDF to…** (Word, Excel, PowerPoint, Markdown, text, images), one **Password** (add or remove) and one **Pages** editor (reorder, rotate, delete, keep selected, insert blank pages, find blank pages). Old links such as `/#/pdf-to-word` and `/tools/protect/` still work and open the new tool with the right option.
- **Calmer design:** one search (Ctrl/Cmd+K or /), a one-row header with a menu for theme, settings and help, no repeated privacy notes, sentence-case groups, no glow or colour cycling, the credits card on the home page only and a slim sign-off elsewhere. A Settings dialog holds Chinese/Japanese/Korean text, the file-details credit and "Clear remembered settings".
- **Tool pages:** one intro line; options appear once a file is added; every tool says why its button is disabled; previews for every kind of result; tools remember your last settings (never passwords; not for Sign, Redact, Fill, Create form or Password), with Reset.
- **Quality of life:** Try a sample PDF (made on your device), sort A-Z and Add more in multi-file tools, Space previews a page, Ctrl/Cmd+S saves the result, Ctrl/Cmd+Z undoes, Share on phones, an app badge during long jobs, open PDFs from your computer with the installed app (Chromium).
- **Faster start:** the first-paint script is 14.9 KB gzip (was 17.4); the CSS was rebuilt and is a quarter smaller.
- Fixes: files added before the engines loaded could show "Something went wrong"; the page heading no longer shows a focus ring after navigation.
- New MossPDF app icon and favicon.

## [2.0.0] - 2026-11-26
Launch polish (roadmap v2.0, D39).
- A page for every tool (`/tools/merge/` and so on) with a short how-to and links to related tools, a help page with answers about privacy, offline use, limits and browsers, plus a sitemap and robots.txt. Same strict security headers as the app; no trackers.
- Help is linked in the footer and the command palette.
- Design pass on phones, tablets and desktops in dark and light:
  - Inside a tool the file tray now lists only files that tool won't use (with the reason), so the tool's options start higher on phones.
  - Conversions (Word, Markdown, PowerPoint...) no longer show a misleading "Saved 98%".
  - My workflows: the step buttons line up.
  - The remove button stays on the file's row on phones; no empty options box while a file is still locked; the "Use Merge" tip only shows when it helps; the privacy log header no longer breaks mid-word.
- Faster first view on slow connections: the tool code loads before the PDF engines, and the footer no longer jumps while the page starts. Lighthouse 96-100 on the home and Merge pages (docs/PERF.md).
- COMPARISON, LEGAL-REVIEW and README refreshed (36 tools and 4 workflows).

## [1.12.0] - 2026-11-24
Fill and sign (roadmap v1.12, D38).
- Create form: add text, multi-line, checkbox, date, dropdown and signature-area fields to a PDF so others can fill it in; then test it in Fill forms.
- Sign: keep signatures and initials on this device for next time (off by default; up to 4; "Forget all"); add today's date under a signature.
- Privacy page updated: signatures are never stored unless you choose to keep them.

## [1.11.0] - 2026-11-24
Conversions (roadmap v1.11, D36-D37).
- PDF to Word keeps pictures, bold and italic (read from the real font data).
- PDF to PowerPoint: each page becomes a full-slide picture (text is not editable, the tool says so).
- PDF to Markdown: headings, paragraphs and lists as a .md file.
- OCR cleans up scans first: straighten, crop off dark scanner edges, clearer text; optionally use the cleaned pages in the PDF.
- 13 more OCR languages, loaded only when chosen: Traditional Chinese, Japanese, Korean, Indonesian, Vietnamese, Thai, Hindi, Arabic, Spanish, French, German, Italian, Portuguese.
- HEIC photos in Images to PDF where the browser opens them itself (Safari).
- CI: the browser install retry now waits for a leftover apt-get instead of failing on its lock.

## [1.10.0] - 2026-11-24
Workspace (roadmap v1.10, D34-D35).
- File tray: files stay loaded while you move between tools ("N files ready" on home), with remove, clear all and undo; files a tool can't use are dimmed with the reason. Kept only while the tab is open.
- One page grid across files in Merge and Organize: file badges, drag pages between files, multi-select to move, rotate or delete, undo and redo.
- Batch on 17 tools, and a failing file no longer stops the rest.
- My workflows: chain 2-5 steps (repair, rotate, crop, flatten, watermark, page numbers, add pages, pages per sheet, compress), save them on this device, export and import them.
- Faster first load: the tool-page shell moved out of the main bundle (27.6 → 16.4 KB gzip).

## [1.9.0] - 2026-11-24
Quality pass (D33, roadmap v1.9).
- Clearer everywhere: buttons say what they do ("Merge PDFs", "Shrink PDF"), each tool has a one-line "how it works", the drop area says which files it takes, and about 70 error messages now say what happened and what to do.
- First-visit hint on home (closable). Better "Continue with" suggestions after a result.
- Accessibility: every tool checked with axe (WCAG 2.2 AA) and a keyboard walk, empty and with a file loaded; disabled buttons now explain why.
- Large files: a plain warning with "Try anyway" before heavy jobs on big files when the device may run short of memory; browser performance budgets for 100 MB and 1000-page files.
- Test runs can no longer hang silently; flaky tests steadied.

## [1.8.0] - 2026-11-23
- PDF to Excel (D32): tables from text positions into .xlsx (a sheet per page) or CSV; numbers become numbers; CSV text cells are guarded against formula injection.
- Extract images (D32): save the pictures inside a PDF (JPEGs byte for byte, others as PNG), optionally skipping tiny ones.
- Split by bookmarks: one file per top-level bookmark, named after it.
- Page numbers and headers: custom text with {n}, {total}, {date}, {file}; skip the first page or pick a range; mirror on even pages; margin.
- Design pass: bookmark rows fit phones, clearer disabled buttons.

## [1.7.0] - 2026-11-23
- PDF to Word (D31): text, paragraphs and headings into an editable .docx, written in the browser (layout, tables and pictures are not kept).
- Bookmarks tool (D31): read, add, rename, nest, reorder and remove bookmarks, or one per page. Merge now adds a bookmark for each file and keeps each file's own bookmarks under it.
- Traditional Chinese, Japanese and Korean text (D30): the footer switch is now "Extra text" with one font at a time.
- Edit PDF: add pictures (JPG, PNG, WebP), undo and redo (buttons and Ctrl+Z / Ctrl+Shift+Z), bold text and white text.

## [1.6.0] - 2026-11-23
- Four new tools (D29): Flatten PDF (forms, or forms and annotations baked into the page), Remove blank pages (pick a sensitivity, see the pages before they go), Pages per sheet (2 or 4 per sheet, or a fold-in-half booklet) and Add blank pages.
- Drop files straight onto a tool on the home page to open them in it.
- Install offer in the footer (Chromium browsers) so MossPDF runs as an app and offline.
- Tool icon data moved out of the main bundle into the pre-seal tools chunk (main 27.7 → 26.4 KB gzip).

## [1.5.0] - 2026-11-23
- Edit PDF (D27): add text (Unicode, Chinese when on), white-out, highlight, rectangle and line to pages; white-out only covers, with a link to Redact.
- Three small tools (D28): Rotate PDF (all or chosen pages, batch), Crop PDF (margins in mm with a live preview; hides edges, content stays in the file) and PDF to text (.txt download, preview and copy).
- Choice cards for Split mode and PDF to images (picture type, sharpness); the result card shows a small local preview of page 1 or the first picture.

## [1.4.0] - 2026-11-21
- Design pass (D26): an icon for every tool, category chips and a three-step cue on home, a larger add-files button, choice cards for Compress, a clearer result card and Chinese text switch.
- Optional Simplified Chinese text (D24): the "Chinese text" switch in the footer loads a 2.2 MB font (about 6,700 common hanzi) before the page seals; fill forms, watermark, page numbers, sign text and the compare report can then use it.
- Tool code moved to its own chunk, loaded before the seal (D25); main bundle 63 to 25 KB gzip.
- Sign on phones: "Make your signature" folds away once placed, and the page comes before the placed list.

## [1.3.0] - 2026-11-21
- Renamed to MossPDF; new address https://mosspdf.pages.dev.
- Liberation Sans is no longer shipped (D22).
- licences.txt is linked from the footer; Terms added to the privacy page.
- Clearer wording on redaction, OCR, signatures, the accessibility check and the clean-copy workflow.

## [1.2.1] - 2026-11-21
- Safety scan uses far less memory on large files (+593 MB to +69 MB on a 193 MB file); repair one input copy less (+772 MB to +578 MB). Results unchanged (docs/PERF.md).

## [1.2.0] - 2026-11-21

- OCR in Chinese (Simplified), Malay and Tamil as well as English, picked on the OCR page and loaded only when chosen; the hidden text layer now uses a glyphless font, so any script is kept.

## [1.1.0] - 2026-11-21
- Unicode text: names like Đặng Thị Hồng, Łukasz, Ş, Greek and Cyrillic now work in fill, page numbers, watermark, sign text, OCR layer and the comparison report (Noto Sans subset, only embedded when needed). CJK, Tamil and emoji are still refused by name.

## [1.0.0] - 2026-11-21
- M9: persona walkthroughs (docs/USABILITY.md) and two polish passes: Sign offered after Merge, 48px file-row and footer tap targets, a reason line when the main button is disabled, placed signatures scroll into view, a carried-over files notice with Clear, a large-file notice while working.
- Privacy page names Cloudflare's standard request logs and lists recently used tools as stored.
- Release zip (`npm run release`) with a one-file local server (`serve.mjs`) that applies the site's security headers.
- Large-file timings (docs/PERF.md), README with screenshots.
- M8: command palette (Ctrl/Cmd+K, header button) and a shortcuts list (?); workflows Small enough to email, Safe to share and Job application pack; batch mode for compress, page numbers, watermark, protect, details and repair (results in a .zip); accessibility check with a saved .txt report.
- M1: shell, file intake, page grid, merge, split, organize, extract, seal and privacy panel, offline PWA.
- M2: images to PDF, PDF to images, compress, page numbers, watermark, document details.
- M3: add/remove password (correct password only), safety scan with cleaned copy, repair.
- M4: fill forms (on-page controls plus a synced fields list, flatten, XFA and signed-PDF warnings) and sign (draw, type or upload a signature, initials, date, text; placed by click, drag, keys). Visual signature only, nothing is stored.
- M7: compare two PDFs (Original / Changed): word diff with ignore case and punctuation, change list, side by side with boxed words, pixel overlay, report PDF and optional .txt.
- M6: redact (SG NRIC/FIN with checksum, phones, emails, addresses, search, hand-drawn boxes, review list; affected pages become pictures plus a hidden text layer, metadata and attachments stripped, verified before saving) and photo clean (EXIF/GPS shown then removed, blur or pixelate boxes; no automatic face detection).

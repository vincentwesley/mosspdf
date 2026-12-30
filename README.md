# MossPDF

Free, private PDF tools that run entirely in your browser. Files never leave your device, and the page proves it: after loading, it locks itself against the network and shows a log of the requests it made.

**Live:** https://mosspdf.pages.dev (installable, works offline after the first visit) · **Stage:** in use, and still growing

![MossPDF home: 31 tools and 4 workflows grouped by task](docs/media/home-1280.png)

## Tools

31 tools and 4 workflows in 6 groups. Every tool also has its own page with a short how-to (for example [/tools/merge/](https://mosspdf.pages.dev/tools/merge/)), and there is a [help page](https://mosspdf.pages.dev/help/).

- **Pages and files:** merge (with a page grid across files), split (by ranges, every N pages, size or bookmarks), Pages (reorder, rotate, delete, keep selected, insert blank pages, find blank pages), pages per sheet and booklets, search many PDFs (a word or phrase across a whole folder, with the page of every place)
- **Convert:** document to PDF (Word files, HTML pages, Markdown, text and EPUB ebooks become PDFs with real text, links and bookmarks), scan to PDF (photograph paper pages: their edges are found, the pages straightened and cleaned up), images to PDF (JPG, PNG, WebP, HEIC where the browser opens it), Convert PDF to Word, Excel or CSV, PowerPoint, Markdown, text or images, extract images
- **Edit:** read and annotate (find words, contents list, highlight, underline or strike through text, notes and pen drawing, saved as real PDF comments other apps can edit), edit PDF (change the words that are there, line by line, in the file's own font where it has the letters; add text, pictures, white-out, highlight and shapes; undo), page numbers and headers, watermark, crop, bookmarks, metadata
- **Fill and sign:** fill forms (printed ones with no fields too: MossPDF finds the lines and boxes), create fillable forms, sign (draw, type or upload; initials, date and text; optionally kept on this device; a visual signature, not a certified one), flatten
- **Protect:** add or remove a password (only with the correct password), redact (remove text, not just cover it: Singapore NRIC/FIN, phones, emails, addresses, search, hand-drawn boxes), photo clean (EXIF and GPS removal, blur boxes), safety scan with a cleaned copy
- **Fix and check:** compress, repair, OCR (17 languages, each loaded only when chosen, with scan clean-up), compare (word diff, side by side, pixel overlay, report), accessibility check
- **Workflows:** Small enough to email, Clean copy to share, Job application pack, and your own chains of 2-5 steps
- **Workbench:** drop a file and get suggestions; each result becomes your working file with Undo and a step history; "Continue with" keeps the file; save your steps as a workflow; command palette (Ctrl/Cmd+K or /); batch on many tools with a zip of results; last-used settings remembered; in Chrome and Edge, "Save to <name>" replaces the PDF you opened (the browser asks first; Undo puts it back)

| Redact | Compare | Sign on a phone |
|---|---|---|
| ![Redact with detected items boxed](docs/media/redact-1280.png) | ![Compare showing changed words](docs/media/compare-changes-1280.png) | ![Sign on a phone](docs/media/sign-375.png) |

| Merge with a page grid | Create a fillable form | Read and annotate |
|---|---|---|
| ![Merge showing two files and their pages in one grid](docs/media/merge-pages-1280.png) | ![Create form with a text field and a checkbox placed](docs/media/create-form-1280.png) | ![Reader with a search match highlighted, a note on the page and the notes list](docs/media/read-1280.png) |

| Scan to PDF | Document to PDF | |
|---|---|---|
| ![A photo of a tilted receipt with its four corners found, beside the straightened, cleaned page](docs/media/scan-1280.png) | ![Document to PDF after reading a Markdown file, with page and text size options and the finished PDF](docs/media/doc-to-pdf-1280.png) | |

## How the privacy works

- The site's CSP allows only its own origin. After the engines load, the page adds a stricter CSP that blocks all network access, and the engine workers have none at all.
- The **Sealed** badge lists the requests since the page loaded that the browser reports. The privacy page explains how to check this yourself in DevTools.
- No accounts, analytics, cookies or ads. The browser stores only settings: your theme, logo size, recently used tools, the OCR languages and Chinese/Japanese/Korean text font you chose, the last settings you used in each tool (never passwords), and workflows you save. Files are never stored. Signatures and initials are never stored unless you choose "Keep on this device"; you can forget them any time.
- See [docs/LEGAL-REVIEW.md](docs/LEGAL-REVIEW.md) for what the app claims and its limits, and [docs/COMPARISON.md](docs/COMPARISON.md) for how it compares with other PDF tools.

## Run it offline from a release

Download `mosspdf-vX.Y.Z.zip` from [Releases](https://github.com/vincentwesley/mosspdf/releases), unzip it, then run `node serve.mjs` inside the folder (Node 18+) and open the address it prints. The bundled server applies the same security headers as the live site.

## Develop

```bash
npm ci --ignore-scripts
npm run pw -- install chromium firefox webkit   # browsers for e2e
npm run dev            # local dev server
npm run check          # typecheck + lint + unit + build
npm run test:e2e       # Playwright, headless, 5 browser projects
npm run release        # after build: release/mosspdf-vX.Y.Z.zip
```

Architecture, decisions and plans live in `docs/` (start with [docs/PLAN.md](docs/PLAN.md)). Large-file timings and Lighthouse scores: [docs/PERF.md](docs/PERF.md). Usability walkthroughs: [docs/USABILITY.md](docs/USABILITY.md).

## Deploy

Cloudflare Pages (https://mosspdf.pages.dev), deployed locally: `npm run deploy`, then `npm run smoke:prod`.

## Secrets and network

No secrets and no third-party network calls at runtime; everything runs in the browser. Provided as is, no warranty.

## Credits

Designed and built by Vin, Vin's Atelier (https://vwesley.dev). Logo by @portus_workstation / @wason25_pz (Instagram); the logo is all rights reserved (see NOTICE.md), not covered by the MIT licence. Third-party components and their licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

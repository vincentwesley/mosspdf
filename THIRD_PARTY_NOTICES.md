# Third-party notices

Everything third-party that ships in the MossPDF build, with author, licence and source. `npm run licences` checks that every production dependency is allowlisted and named here.

## Code that ships in the app (production dependencies)

| Item | Author | Licence | Source |
|------|--------|---------|--------|
| pdfjs-dist 6.5.438 (pdf.js: rendering, thumbnails; also the pdf.js worker) | Mozilla and contributors | Apache-2.0 | https://github.com/mozilla/pdf.js |
| @cantoo/pdf-lib 2.11.1 (repair and metadata pass, runs in the ops worker only) | Cantoo (fork), Andrew Dillon (original pdf-lib) | MIT | https://github.com/cantoo-scribe/pdf-lib |
| @neslinesli93/qpdf-wasm 0.3.1 (qpdf compiled to WebAssembly: page assembly, inspection) | Tommaso Pifferi | ISC (wrapper); the bundled qpdf is Apache-2.0, Copyright Jay Berkenbilt | https://github.com/neslinesli93/qpdf-wasm, https://github.com/qpdf/qpdf |
| @jsquash/jpeg 1.6.0 (MozJPEG compiled to WebAssembly: image recompression in compress, ops worker only; its codec/LICENSE.codec.md covers MozJPEG, IJG and libjpeg-turbo terms: BSD-3-Clause, IJG, Zlib. This software is based in part on the work of the Independent JPEG Group.) | Jamie Sinclair (repackaged from Squoosh by Google) | Apache-2.0 | https://github.com/jamsinclair/jSquash |
| tesseract.js-core 7.0.0 (Tesseract OCR compiled to WebAssembly, SIMD + LSTM build; its JS glue is bundled into the OCR worker, the .wasm is loaded only on the OCR page; bundles Tesseract (Apache-2.0, Google and contributors) and Leptonica (BSD-2-Clause, Dan Bloomberg) among other libraries) | Jerome Wu and contributors | Apache-2.0 | https://github.com/naptha/tesseract.js-core, https://github.com/tesseract-ocr/tesseract |
| libpng, libtiff, zlib, libjpeg (Independent JPEG Group), libwebp, giflib (compiled into the OCR wasm above, with Leptonica; this software is based in part on the work of the Independent JPEG Group) | Glenn Randers-Pehrson and the libpng authors; Sam Leffler and Silicon Graphics; Jean-loup Gailly and Mark Adler; Independent JPEG Group; Google (libwebp); Eric S. Raymond (giflib) | libpng-2.0; libtiff licence (BSD-style); Zlib; IJG; BSD-3-Clause; MIT | https://github.com/pnggroup/libpng, https://libtiff.gitlab.io/libtiff/, https://github.com/madler/zlib, https://www.ijg.org/, https://github.com/webmproject/libwebp, https://giflib.sourceforge.net/ |
| @tesseract.js-data/eng 1.0.0 (English language data, the 4.0.0_best_int model: tessdata_best, integer-quantised; shipped gzipped as `assets/eng.traineddata-*.gz`, OCR page only) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/chi_sim 1.0.0 (Simplified Chinese language data, the 4.0.0_best_int model, gzipped as `assets/chi_sim.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/msa 1.0.0 (Malay language data, the 4.0.0_best_int model, gzipped as `assets/msa.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/tam 1.0.0 (Tamil language data, the 4.0.0_best_int model, gzipped as `assets/tam.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/chi_tra 1.0.0 (Traditional Chinese language data, the 4.0.0_best_int model, gzipped as `assets/chi_tra.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/jpn 1.0.0 (Japanese language data, the 4.0.0_best_int model, gzipped as `assets/jpn.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/kor 1.0.0 (Korean language data, the 4.0.0_best_int model, gzipped as `assets/kor.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/ind 1.0.0 (Indonesian language data, the 4.0.0_best_int model, gzipped as `assets/ind.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/vie 1.0.0 (Vietnamese language data, the 4.0.0_best_int model, gzipped as `assets/vie.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/tha 1.0.0 (Thai language data, the 4.0.0_best_int model, gzipped as `assets/tha.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/hin 1.0.0 (Hindi language data, the 4.0.0_best_int model, gzipped as `assets/hin.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/ara 1.0.0 (Arabic language data, the 4.0.0_best_int model, gzipped as `assets/ara.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/spa 1.0.0 (Spanish language data, the 4.0.0_best_int model, gzipped as `assets/spa.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/fra 1.0.0 (French language data, the 4.0.0_best_int model, gzipped as `assets/fra.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/deu 1.0.0 (German language data, the 4.0.0_best_int model, gzipped as `assets/deu.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/ita 1.0.0 (Italian language data, the 4.0.0_best_int model, gzipped as `assets/ita.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @tesseract.js-data/por 1.0.0 (Portuguese language data, the 4.0.0_best_int model, gzipped as `assets/por.traineddata-*.gz`, loaded only when that language is chosen on the OCR page) | tesseract.js contributors (data from the Tesseract project, Google and contributors) | MIT (package); the model is Apache-2.0 | https://github.com/naptha/tessdata, https://github.com/tesseract-ocr/tessdata_best |
| @cantoo/fontkit 2.0.12 (embeds the Unicode text font in stamps, fill, sign, OCR layer and report; ops worker only) | Devon Govett and contributors (Cantoo fork) | MIT | https://github.com/cantoo-scribe/fontkit |
| brotli 1.3.3, dfa 1.2.0, restructure 3.0.2 (dependencies of @cantoo/fontkit; the brotli decoder is Copyright 2013 Google Inc., Apache-2.0) | Devon Govett, Google (brotli decoder) | MIT; Apache-2.0 (brotli decoder) | https://github.com/devongovett/brotli.js, https://github.com/devongovett/dfa, https://github.com/devongovett/restructure |
| base64-js 1.5.1 (dependency of @cantoo/fontkit) | T. Jameson Little | MIT | https://github.com/beatgammit/base64-js |
| Pixelarticons 2.4.2 (the tool icons' glyph paths in `src/ui/icondata.ts`, copied as path data; not a dependency; licence in `licences/pixelarticons-mit.txt`) | Gerrit Halfmann | MIT | https://github.com/halfmage/pixelarticons |
| fflate 0.8.3 (zip downloads in the app; also a dependency of @cantoo/pdf-lib) | Arjun Barrett | MIT | https://github.com/101arrowz/fflate |
| culori 4.0.2 (dependency of @cantoo/pdf-lib) | Dan Burzo | MIT | https://github.com/Evercoder/culori |
| html-entities 2.6.0 (dependency of @cantoo/pdf-lib) | Marat Dulin | MIT | https://github.com/mdevils/html-entities |
| node-html-better-parser 1.5.9 (dependency of @cantoo/pdf-lib) | Xiaoyi Shi and contributors | MIT | https://github.com/Rexxars/node-html-better-parser |
| tslib 2.8.1 (dependency of @cantoo/pdf-lib) | Microsoft | 0BSD | https://github.com/Microsoft/tslib |
| web-ifc 0.0.81 (reads IFC models for IFC to PDF; its JS is bundled into the IFC worker and `web-ifc.wasm` loads only on the IFC to PDF page; used unmodified, source at the link; the multithreaded and Node builds are not shipped) | That Open Company and contributors | MPL-2.0 | https://github.com/ThatOpen/engine_web-ifc |
| Libraries compiled into `web-ifc.wasm`, as named in its symbols: CDT (constrained Delaunay triangulation), glm (OpenGL Mathematics), tinynurbs, spdlog with its bundled {fmt} | Artem Amirkhanov (CDT); G-Truc Creation (glm); Pradeep Kumar Jayaraman (tinynurbs); Gabi Melman and contributors (spdlog); Victor Zverovich and contributors ({fmt}) | MPL-2.0 (CDT); MIT (glm, chosen from its MIT / Happy Bunny dual licence); BSD-3-Clause (tinynurbs); MIT (spdlog, {fmt}) | https://github.com/artem-ogre/CDT, https://github.com/g-truc/glm, https://github.com/pradeep-pyro/tinynurbs, https://github.com/gabime/spdlog, https://github.com/fmtlib/fmt |

Full licence texts: /licences.txt on the site and licences.txt in the release zip.

`@napi-rs/canvas` 1.1.1 and its platform packages (`@napi-rs/canvas-android-arm64`, `@napi-rs/canvas-darwin-arm64`, `@napi-rs/canvas-darwin-x64`, `@napi-rs/canvas-linux-arm-gnueabihf`, `@napi-rs/canvas-linux-arm64-gnu`, `@napi-rs/canvas-linux-arm64-musl`, `@napi-rs/canvas-linux-riscv64-gnu`, `@napi-rs/canvas-linux-x64-gnu`, `@napi-rs/canvas-linux-x64-musl`, `@napi-rs/canvas-win32-arm64-msvc`, `@napi-rs/canvas-win32-x64-msvc`) are optional dependencies of pdfjs-dist, MIT, Brooooooklyn (https://github.com/Brooooooklyn/canvas). They are only used by Node tests and are not in the browser build.

## Data bundled with pdf.js (packed into `assets/pdfjs-data-*.bin`, from pdfjs-dist)

pdf.js itself is Apache-2.0. These binary files come with their own licences, shipped in the pdfjs-dist package (`cmaps/LICENSE`, `standard_fonts/LICENSE_*`, `wasm/LICENSE_*`):

| Item | Author | Licence | Source |
|------|--------|---------|--------|
| `cmaps/*.bcmap` (Adobe CJK character maps) | Adobe Systems Incorporated | BSD-3-Clause (Adobe, 1990-2009) | https://github.com/mozilla/pdf.js/tree/master/external/bcmaps |
| `standard_fonts/Foxit*.pfb` (substitutes for the 14 standard PDF fonts) | Foxit Software, PDFium authors | BSD-3-Clause (PDFium, 2014) | https://github.com/mozilla/pdf.js/tree/master/external/standard_fonts |
| `wasm/jbig2.wasm` (JBIG2 image decoder) | PDFium authors, Mozilla | BSD-3-Clause | https://pdfium.googlesource.com/pdfium/ |
| `wasm/openjpeg.wasm` (JPEG 2000 decoder) | OpenJPEG contributors, Mozilla | BSD-2-Clause | https://github.com/uclouvain/openjpeg |
| `wasm/qcms_bg.wasm` (colour management) | Mozilla (qcms) | MIT | https://github.com/FirefoxGraphics/qcms |
| `wasm/quickjs-eval.wasm` (JavaScript in PDF forms engine; packed into the data file) | Fabrice Bellard, Charlie Gordon | MIT | https://bellard.org/quickjs/ |

pdf.js's Liberation Sans fonts (GPL-2) are deliberately not shipped (D22).

## Fonts (`src/fonts/`)

All under the SIL Open Font License 1.1, full text in `src/fonts/OFL.txt` (it travels with the fonts):
- Space Grotesk (The Space Grotesk Project Authors)
- Inter (The Inter Project Authors)
- Silkscreen (The Silkscreen Project Authors)
- JetBrains Mono (The JetBrains Mono Project Authors)
- Noto Sans SC, subset (Adobe and The Noto Project Authors, OFL-1.1; `src/fonts/notosanssc-gb2312-400-normal.ttf`, GB2312 hanzi, CJK punctuation, full-width forms, ASCII and Latin-1 cut from the google/fonts variable TTF with `scripts/subset-cjk.py`; renamed "MossPDF Sans SC" because the original reserves the name "Source"; loaded only when chosen under "Extra text", D24, D30)
- Noto Sans TC, subset (Adobe and The Noto Project Authors, OFL-1.1; `src/fonts/notosanstc-big5-400-normal.ttf`, Big5 level 1 hanzi, plus punctuation, full-width forms, ASCII and Latin-1 cut from the google/fonts variable TTF with `scripts/subset-cjk.py`; renamed "MossPDF Sans TC" because the original reserves the name "Source"; loaded only when chosen under "Extra text", D30)
- Noto Sans JP, subset (Adobe and The Noto Project Authors, OFL-1.1; `src/fonts/notosansjp-jisx0208-400-normal.ttf`, JIS X 0208 kana and kanji, plus punctuation, full-width forms, ASCII and Latin-1 cut from the google/fonts variable TTF with `scripts/subset-cjk.py`; renamed "MossPDF Sans JP" because the original reserves the name "Source"; loaded only when chosen under "Extra text", D30)
- Noto Sans KR, subset (Adobe and The Noto Project Authors, OFL-1.1; `src/fonts/notosanskr-hangul-400-normal.ttf`, all Hangul syllables and compatibility jamo, plus punctuation, full-width forms, ASCII and Latin-1 cut from the google/fonts variable TTF with `scripts/subset-cjk.py`; renamed "MossPDF Sans KR" because the original reserves the name "Source"; loaded only when chosen under "Extra text", D30)
- Noto Sans, subset (The Noto Project Authors; `src/fonts/notosans-unicode-400-normal.ttf`, Latin, Latin Extended, Vietnamese, Greek and Cyrillic cut from NotoSans-Regular of the `@expo-google-fonts/noto-sans` 0.4.2 package with `pyftsubset`; drawn into PDFs by stamps, fill, sign, OCR layer and report when text goes beyond WinAnsi, D20)
- Caveat (The Caveat Project Authors; the typed-signature handwriting in Sign, from the Fontsource package build https://fontsource.org/fonts/caveat)

## Art and brand

- The house credits card art (`creator.webp`) and the logo are the owner's own and the commissioned logo; all rights reserved, not MIT (see `NOTICE.md`, `src/credits/PROVENANCE.md`).
- The page-grid and file icons (`src/ui/icons.ts`) are simple strokes drawn for this project. No Pixelarticons, Kenney or other third-party icon or art packs are shipped.

## Test and tooling only (not shipped)

- `tests/corpus/external/irs-fw9.pdf`: IRS Form W-9, Internal Revenue Service, public domain (US federal work, 17 USC 105), https://www.irs.gov/pub/irs-pdf/fw9.pdf. Downloaded on demand by `scripts/corpus.mjs --external`, not committed.
- `tests/corpus/generated/*`: self-generated, CC0 (see `tests/corpus/README.md`).
- `tests/fixtures/cad/*.dxf`: self-generated sample drawings, CC0, made by `scripts/cad/make-sample-dxf.py` with ezdxf 1.4.2 (MIT, Manfred Moitzi, https://github.com/mozman/ezdxf). ezdxf is only needed to remake them; it is not installed by npm and not part of the build.
- `tests/fixtures/cad/sample-house.ifc`: self-generated sample model, CC0, written by `scripts/cad/make-sample-ifc.py` (Python standard library only).
- `src/cad/pdf/helv.ts`: Helvetica character widths (WinAnsi) for laying out text in CAD PDFs, taken from the standard-font metrics in @cantoo/pdf-lib (MIT), which come from Adobe's Core 14 AFM files (free to use and redistribute under Adobe's AFM licence). Data only; no font file is shipped, PDF readers supply Helvetica.
- qpdf CLI 12.4.2 (Apache-2.0), used by tests as an independent verifier, not committed.
- Dev dependencies (Vite, Vitest, Playwright, axe-core, fast-check, ESLint, TypeScript, wrangler, knip) are MIT, Apache-2.0 or ISC and are not part of the build output.

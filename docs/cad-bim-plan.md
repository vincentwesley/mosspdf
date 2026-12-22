# CAD & BIM in MossPDF: research and plan

Status: plan, 2026-12-16. Nothing here is built yet; the build PRs follow this file.

MossPDF stays a PDF app first. CAD & BIM is an extra section for architects and engineers who need a PDF from a drawing or a model. The rule that cannot bend: **every conversion runs fully in the browser, with no upload, no cloud API and no account.** Where a format can't be read that way, MossPDF says so plainly and shows how to get a PDF or an open format out of the program that made the file.

## 1. Summary

| Rank | Format | Verdict | Why |
| --- | --- | --- | --- |
| 1 | **DXF** (2D CAD) | **Build first** | Every CAD program exports it, it is a published text format, and we can write the reader ourselves (MIT, no dependency, small). Output is a true vector PDF drawing at a chosen scale and sheet size. |
| 2 | **IFC** (BIM) | **Build second** | The open BIM format; Revit, ArchiCAD, Vectorworks and Tekla all export it. `web-ifc` (MPL-2.0, compatible) reads it in the browser. Output: one floor plan per storey (cut through the model) plus a list of what is in it. Heavier (about 1.2 MB gzip). |
| 3 | **Revit** (.rvt, .rfa) | **Help page only** | Closed format. The only readers are Autodesk's paid cloud service or the paid ODA BimRv SDK. MossPDF recognises the file and shows how to export PDF, IFC or DXF from Revit. |
| 4 | **DWG** (CAD) | **Help page only** | The only open reader is LibreDWG (GPL-3.0), which would put MossPDF's MIT code under GPL terms when combined; the commercial one (ODA) is paid. MossPDF recognises the file and explains the free routes (DWG TrueView makes a PDF; any CAD program saves DXF). |
| 5 | STL (3D print / mesh) | Later, if wanted | Easy to read ourselves, but a mesh gives a picture, not a drawing. Of little use to architects. |
| 6 | STEP (mechanical CAD) | Not now | The browser reader (`occt-import-js`, LGPL-2.1) is 7.6 MB of wasm, over the whole current wasm budget, and the audience is mechanical engineers, not architects. |

**First two to build: DXF, then IFC floor plans.** The Revit and DWG help pages ship with the DXF work because they cost little and answer the most common question ("I have a Revit file").

## 2. How it fits MossPDF without slowing the PDF tools

MossPDF loads every engine and then seals itself (D14): after the seal the page cannot fetch anything or start new workers. OCR already solves "heavy code only for the people who use it" (D16, D21): the OCR engine loads only when the page boots on `#/ocr`, and opening OCR from elsewhere offers "Load the OCR engine", which reloads the tab on that route. CAD & BIM follows the same pattern.

- **Separate engine, separate worker.** A `cad` engine in `src/core/engines.ts` loads only when the page boots on a CAD route (`#/cad`, `#/dxf-to-pdf`, later `#/ifc-to-pdf`). It starts `src/workers/cad.worker.ts`, waits for its `init` reply before the seal (D14 rule), and passes in any wasm by message. No CAD code is in the main bundle, the tools chunk beyond a small tool page, or the ops worker.
- **The PDF tools are untouched.** A visitor who never opens CAD & BIM downloads nothing new. The budget check gets a test that the main bundle and the default pre-seal downloads stay the same size.
- **One link on home, not a new grid.** The home tool map stays as it is. A single quiet line at the end, "Working with CAD or BIM files? CAD & BIM", opens a CAD & BIM page listing its tools and the Revit / DWG help. The CAD tools are `hidden` rows in `src/tools/index.ts` so the main lists and palette groups don't grow; the palette still finds them by name ("dxf", "revit", "ifc", "dwg").
- **Dropping a CAD file on home.** Today home refuses a non-PDF. It will recognise `.dxf`, `.ifc`, `.dwg`, `.rvt` and `.rfa` by extension and first bytes and point to the right CAD & BIM page instead of a generic error.
- **Offline.** The CAD engine is not precached (like OCR languages, D16): it caches after its first use.

## 3. Revit (.rvt, .rfa): the honest answer

**There is no free, legal way to read a Revit file in the browser.**

- Revit files are an undocumented Autodesk format inside a Microsoft compound-file container. Autodesk publishes no specification.
- **Autodesk Platform Services, Model Derivative API**: converts Revit in Autodesk's cloud. It needs an Autodesk developer account and app, uploads the file to Autodesk, and is a metered paid API ("Automation API, Model Derivative API, Flow Graph Engine API, and Reality Capture API are rated", with a limited free tier per month). Ruled out: it breaks "files never leave the device" and needs an account. Source: https://aps.autodesk.com/blog/aps-business-model-evolution (read 2026-12-16).
- **ODA BimRv SDK** (Open Design Alliance): reads Revit files offline, but only as a paid extension. ODA membership is USD 3,000 to join and 2,250 a year (Commercial), and BimRv is not included in any tier: it is an extra USD 6,250 (Sustaining) or 12,500 (Founding). The non-commercial membership can't be used in a distributed product. Ruled out: paid, and the brief says no paid SDKs. Source: https://www.opendesign.com/pricing.md (read 2026-12-16).
- No open-source project reads Revit geometry. Guessing at the format would give wrong drawings, which is worse than none.

**Plan: a help page, plus recognition.**

- When someone drops a `.rvt` or `.rfa` (on home or on any CAD page), MossPDF checks the first bytes (`D0 CF 11 E0`, the compound-file signature) and shows the Revit help instead of an error.
- The help page gives three routes, each with the menu path from Autodesk's own help, and then the matching MossPDF tool:
  1. **PDF straight from Revit** (built in since Revit 2022, https://help.autodesk.com/cloudhelp/2022/ENU/Revit-WhatsNew/files/GUID-1F2901D9-3EC3-4CB8-93B7-F4A687993A29.htm): File > Export > PDF. Then use MossPDF to merge, number, stamp, compress or protect the sheets.
  2. **IFC**: File > Export > IFC, choose a setup, Export (Revit 2025 help: https://help.autodesk.com/cloudhelp/2025/ENU/Revit-DocumentPresent/files/GUID-14037C31-EBAD-41A8-9099-E6DD65BB626E.htm). Then MossPDF's IFC to PDF (when built).
  3. **DWG or DXF**: File > Export > CAD Formats > DWG or DXF (Revit help: https://help.autodesk.com/cloudhelp/2023/ENU/Revit-DocumentPresent/files/GUID-42C75024-4D71-4831-8910-2747168624A3.htm). Then MossPDF's DXF to PDF.
- No Autodesk logo or artwork; "Revit" is named only to say which files the page is about, with the trademark line "Revit and AutoCAD are trademarks of Autodesk, Inc. MossPDF is not affiliated with or endorsed by Autodesk."

## 4. DWG: the honest answer

- DWG is Autodesk's native AutoCAD format. Autodesk publishes no specification.
- **LibreDWG** (GNU project) reads it, and a browser build exists (`@mlightcad/libredwg-web` 0.9.12 on npm). Its licence is **GPL-3.0** (npm metadata and the GNU project). Shipping it inside MossPDF would make the combined app a GPL-3.0 work: the MIT licence of MossPDF's own files could stay, but anyone receiving the app would get GPL rights and duties over the whole. That is a licence decision for Vin, and the safer default is **no**.
- **ODA Drawings SDK** reads DWG but needs a paid ODA membership (above). Ruled out.
- **Plan: a help page, plus recognition.** A `.dwg` starts with `AC10` and a version code (for example `AC1032` = AutoCAD 2018 format); MossPDF names the version and shows the free routes:
  1. **DWG TrueView** (Autodesk, free, Windows): can "create DWF, DWFx, PDF, JPG, and PNG files from DWG files" and publish sheet sets to PDF (Autodesk help, https://help.autodesk.com/cloudhelp/2024/ENU/DWGTrueView/files/GUID-3B781BF9-BE26-4E33-854E-BE5C6BCF8243.htm). Then MossPDF for the PDF jobs.
  2. **Save As DXF** in AutoCAD, BricsCAD, DraftSight, LibreCAD (reads DWG through LibreDWG on the user's own computer) or any CAD program, then MossPDF's DXF to PDF.
  3. The ODA File Converter also converts DWG to DXF; its download page now offers a 60-day trial, so the help page mentions it only as "check its current terms" (https://www.opendesign.com/guestfiles/oda_file_converter.md).

## 5. DXF to PDF (build first)

**Format.** DXF is Autodesk's published exchange format (the DXF Reference is free on Autodesk's help site). ASCII DXF is plain text: pairs of a group code and a value. Binary DXF (rare) starts with `AutoCAD Binary DXF`; first version refuses it with a clear message.

**Library choice: our own reader, no dependency.**

| Option | Licence | Size (gzip) | Notes |
| --- | --- | --- | --- |
| Own reader in `src/cad/dxf/` | MIT (ours) | about 10 to 15 KB | Full control, tested with our own samples and property tests. Chosen. |
| `dxf-parser` 1.1.2 | MIT | 7 KB | No HATCH (filled areas, common in architecture); last release November 2021. |
| `dxf` 5.3.1 | MIT | 45 KB | Has HATCH and an SVG writer; pulls in lodash and commander. A reasonable fallback if our reader stalls. |
| `dxf-viewer` 1.0.51 | MPL-2.0 | | A WebGL viewer, not a PDF path. |
| `dxf-json` 0.21.5 | GPL-3.0 | | Ruled out (GPL). |

Versions and licences from the npm registry, 2026-12-16.

**What the first version draws (model space):**
- LINE, LWPOLYLINE and POLYLINE (with arc bulges, closed or open, constant width), CIRCLE, ARC, ELLIPSE (and elliptical arcs), SPLINE (evaluated to short segments), POINT, SOLID, 3DFACE (flattened), HATCH (solid fill; pattern hatches drawn as their outline in the first version, said on the page), TEXT and MTEXT (formatting codes stripped, alignment and rotation kept), INSERT (blocks, nested, scaled, rotated, mirrored, with column/row arrays), DIMENSION (drawn from its own block, which CAD programs write out).
- Layers: on/off and frozen respected; the tool lists the layers with checkboxes so you can leave some out.
- Colours: AutoCAD colour index and true colour. Default output is **black lines on white**, the usual way drawings are plotted (colour 7 is white-on-black on screen); "Keep colours" is a choice.
- Line weights from the drawing (group 370) where set, else a thin default. Linetypes (dashed, centre): the first version draws continuous lines and says so; dashed patterns come in a follow-up.
- Units from `$INSUNITS` (millimetres, metres, inches, feet...), used for true scale.

**PDF output.**
- Vector paths and text, not a picture: it stays sharp at any zoom and prints at true scale.
- Sheet: ISO A4 to A0 and ANSI A to E, portrait or landscape (chosen to fit by default), 10 mm margin.
- Scale: "Fit to sheet" (default), or a fixed architectural scale (1:1, 1:5, 1:10, 1:20, 1:50, 1:100, 1:200, 1:500, 1:1000). If the drawing doesn't fit at that scale, the tool says which sheet would fit.
- A small title strip on the sheet edge: file name and scale (on by default, can be switched off).
- Text uses Helvetica, or Noto Sans when the text needs it (the existing `pickFont`). CAD SHX fonts are not available in a browser, so text looks a little different from AutoCAD; the page says so.
- Later (not in the first PRs): paper-space layouts with viewports, so each layout becomes a PDF page; PDF layers (optional content) matching the DXF layers; linetype patterns; pattern hatches.

**Size and speed.** The reader streams the text in chunks and keeps only what it draws. Target: a 20 MB DXF (about 300,000 entities) to PDF in under 10 seconds in the worker on a mid-range laptop; refuse files over 150 MB with a plain message (the browser tab's memory is the practical ceiling, PERF.md). Progress and Cancel use the existing job runner.

**Errors people will see** (plain words, no stack traces):
- "This is a DWG file, not DXF" (with the DWG help), "This is a Revit file" (with the Revit help), "This DXF is in binary form", "This DXF has nothing drawn in model space" (with the layout names it found), "This file isn't a DXF", "Part of this drawing couldn't be read (N items skipped: ...)" as a warning on the result, not a failure.

**Tests.**
- Sample DXF files written by our own test code (a room plan with walls, doors as blocks, hatched columns, text, dimensions; every entity type; edge cases: nested and mirrored blocks, bulges, splines, empty layers, unicode text, huge coordinates). No real client drawings, no third-party samples unless openly licensed and recorded in THIRD_PARTY_NOTICES.md.
- Unit tests on the reader and on the geometry (bulge arcs, ellipse ranges, block transforms) with fast-check property tests.
- Round trip: render to PDF, read it back with pdf.js, check page size, scale (a 1 m line at 1:100 measures 10 mm) and text.
- e2e: open the CAD page, convert a sample, download, no request after the seal, axe clean, 375 px and desktop, dark and light.

## 6. IFC to PDF (build second)

**Library: `web-ifc` 0.0.81** (That Open Company, https://github.com/ThatOpen/engine_web-ifc).
- Licence: **MPL-2.0** (the LICENSE.md in the package). MPL is file-level copyleft: we can ship its unmodified files inside an MIT app, provided we keep its licence notice and tell recipients where its source is (THIRD_PARTY_NOTICES.md and the licences page). If we ever changed its files, those files would stay MPL. Compatible.
- Size: `web-ifc.wasm` 1.7 MB (620 KB gzip) and `web-ifc-api.js` 6.1 MB (540 KB gzip). This is more than the whole current `.js` budget (3,200 KB raw), so `budgets.json` needs a separate line for the opt-in CAD engine (the same reason the OCR languages sit in `.gz`). The default page does not grow.
- Alternative: `@ifc-lite/parser` 11.4.3 (MPL-2.0, Rust/wasm, newer, more dependencies). Kept as a fallback.

**What the PDF shows.** An IFC file is a 3D model, not drawings, so MossPDF makes simple drawings from it:
- **One floor plan per storey**: the model is cut by a horizontal plane at the storey level plus 1.2 m (changeable). Cut walls, columns and slabs are drawn as thick outlines, everything below the cut (furniture, stairs, slab edges) as thin lines, doors and windows by their cut outline. Scale and sheet choices as in DXF.
- **A model summary page**: project name, storeys with elevations, counts of walls, doors, windows, spaces, and a table of spaces (rooms) with name and area where the file has them.
- What it is not: Revit's annotated sheets. There are no dimensions, tags, room labels placed by a designer, or hatch patterns from the authoring tool. The tool page says this in one line.
- Later, if wanted: sections and elevations (the same cut, vertical), an isometric overview picture.

**Size and speed.** web-ifc streams geometry per element. Target: a 50 MB IFC under 30 s; refuse over 200 MB. Tested with IFC files made by our own test code (web-ifc can also write IFC) and, if needed, openly licensed samples (the buildingSMART sample files are CC BY 4.0; record any used).

**As built (2026-12-17, IFC to PDF PR).**
- Own worker (`src/workers/ifc.worker.ts`), not the DXF worker, so DXF to PDF stays small. The `ifc` engine loads only when the page boots on `#/ifc-to-pdf` (the CAD & BIM page does not load it). The wasm is fetched before the seal and posted to the worker; inside the worker a fetch shim hands web-ifc those bytes and refuses every other request (the worker CSP blocks network anyway). Single-thread build only.
- Plans (`src/cad/ifc/plan.ts`, `read.ts`): the section is web-ifc's own cut (`GetSection`) at storey level + cut height (0.9 to 1.8 m, default 1.2). Walls, columns, slabs and roofs, structure (beams, members), stairs and ramps cut through get a fill and 0.5 mm lines, other cut elements 0.25 mm, elements whose top lies between the storey floor and the cut (furniture, stairs, slab edges) thin grey lines. Room names and areas are placed at each room's centre, sized to 2.5 mm on paper. Areas come from the file's quantities, or are measured from the room's outline and marked `*`. All storeys share one extent, so they print at the same scale and line up.
- Summary page (`src/cad/ifc/summary.ts`): file, IFC version, units, storeys with levels, element counts by plain name ("Walls", "Doors"), rooms by storey with a total. Long room lists continue on more pages.
- Tested on a generated two-storey sample (`scripts/cad/make-sample-ifc.py`) and on That Open's IFC2X3 example model (not committed). Timed on 21 Dec 2026 on a 61 MB model made by `scripts/cad/make-large-ifc.py` (24 storeys of 225 flats, 59,424 elements, 5,400 rooms; generated, so no third-party licence), Chromium on the cloud test machine: read 10.4 s, plans for all storeys 2.5 s, PDF 1.3 s (95 pages, 3.0 MB), browser memory peak about 1.1 GB. Plans used to call web-ifc's `GetSection`, which re-meshes the whole model each time (about 7 s a storey, 3 minutes for this model, with the Make button greyed out and no progress); `storeyPlan` now cuts each element's own mesh with `SectionMesh`, only for elements whose height range crosses the plane (an element only touching it is not cut, as before). A unit test checks the cut outline matches `GetSection` at five heights.
- Size: the worker JS is 3.6 MB and the wasm 1.7 MB (raw). They have their own line in `budgets.json` (`match:` key, 5,600 KB) and are left out of the service worker's install-time precache; they are cached the first time IFC to PDF loads, like the OCR engine. The boot JS budget went from 16 to 16.5 KB gzip: the engines module carries one more engine entry and two asset URLs (16.1 KB now).
- Licences: web-ifc and the libraries in its wasm (CDT, glm, tinynurbs, spdlog with {fmt}) are listed in THIRD_PARTY_NOTICES.md with their licence texts in `licences.txt`. `npm run licences` allows MPL-2.0 for `web-ifc` only.

## 7. Lower priority formats

- **STL**: binary or ASCII triangle meshes. Our own reader (about 2 KB) and a drawing of the model from three sides plus an isometric view, painter's order with flat shading. Useful for 3D printing hobbyists, rarely for architects. Build only if Vin wants it.
- **STEP / IGES**: needs OpenCascade compiled to wasm (`occt-import-js` 0.0.23, LGPL-2.1; 7.6 MB wasm). LGPL is workable for a separate, replaceable file, but the size is over the current wasm budget on its own and the audience is mechanical. Not planned.
- **DGN, SKP, PLN (ArchiCAD), 3DM**: closed or no permissive reader. The CAD & BIM page lists them with "export PDF, IFC or DXF from your program first".

## 8. Licence check summary

| Component | Licence | OK with MossPDF (MIT)? | Source |
| --- | --- | --- | --- |
| Own DXF reader | MIT (ours) | Yes | |
| web-ifc 0.0.81 | MPL-2.0 | Yes, unmodified files with notice and source link | package LICENSE.md, npm |
| dxf-parser 1.1.2 (not used) | MIT | Yes | npm |
| dxf 5.3.1 (fallback) | MIT | Yes | npm |
| LibreDWG / @mlightcad/libredwg-web | GPL-3.0 | **No, unless Vin chooses GPL for the app** | npm, GNU project |
| occt-import-js (not used) | LGPL-2.1 | Workable, not planned | npm |
| ODA SDKs, Autodesk APS | Paid / cloud | **No** (brief rules them out) | opendesign.com, aps.autodesk.com |

## 9. Build plan (small draft PRs)

Each PR is a draft, based on the `v3` branch (MossPDF v3.0.0, PR #27) so it doesn't clash with it, with tests, `npm run check`, budgets, licences and the touched e2e specs passing. Nothing is deployed.

1. **This plan** (docs only).
2. **CAD & BIM page, Revit and DWG help, file recognition.** The hub page, the one link on home, `hidden` tool rows, recognition of `.rvt/.rfa/.dwg/.dxf/.ifc` on home and in the CAD page, help text with sources. No engine yet.
3. **DXF reader** (`src/cad/dxf/`): parser and geometry to a neutral "drawing" (paths, fills, text, layers), with unit and property tests. No UI.
4. **DXF to PDF tool**: the `cad` engine and worker (loaded only on CAD routes), the PDF writer, sheet and scale options, layer list, errors, e2e.
5. **IFC to PDF**: web-ifc in its own worker, storey plans and the summary page, budget line, notices, tests.

## 10. Decisions for Vin

None block the work.
- Whether a "CAD & BIM" line on home is the right entry point (default: one quiet link at the end of home, nothing else changes).
- DWG: stay with the help page (default), or accept GPL-3.0 for the whole app to read DWG with LibreDWG. Recommendation: help page.
- The IFC engine adds about 1.2 MB gzip for people who open IFC to PDF (default page unchanged). Fine as an opt-in, like OCR.

_Not legal advice: licence notes are a developer's reading of the licence texts._

# MossPDF v3: simpler, file-first, calmer

## Context
v2.0.0 is live. You asked for a UI/UX pass that makes MossPDF simpler, clearer, cleaner and more efficient, plus more quality-of-life features. You're fine with bending the current design rules where they hurt quality, you prefer a long careful session, and you want testing left to one round at the end.

The research covered live screenshots at 375px and 1280px, a code audit, and the UX of iLovePDF, Smallpdf, PDF24, Sejda, Stirling-PDF v2, BentoPDF and Apple Preview. It found:
- **Repetition:** the privacy promise appears about 8 times.
- **Duplicate controls:** two tool searches, and two "Choose files" buttons read out.
- **Too much intro:** a hint banner, 3 steps and a trust line on home; 3 intro lines on every tool page.
- **Controls too early:** options and a disabled button show before any file is added.
- **A long catalogue:** 36 tools in 9 groups, and the home page is about 5,000px tall on phones.
- **Inconsistent tools:** two radio styles, three ways of choosing pages, and missing headings, "why is this disabled" messages and next steps.
- **Heavy decoration:** colour cycling, glow on every card, and the full credits card under every tool.
- **Messy CSS:** layered by milestone, with dead and duplicate rules.
- **Small bugs:** a blue focus ring on the heading, the phone header wraps to 3 rows, and the home page shows nothing without scripts.

**Your decisions:**
- File-first workbench.
- Moderate tool merge, from 36 to about 26 tools.
- Calm house style: full credits card on home only, a slim sign-off on tool pages.

## Setup
- The local folder was cleared on 2026-11-28.
- Re-clone `vincentwesley/mosspdf` into `C:\Coding Projects\mosspdf`.
- `npm ci --ignore-scripts`, then `PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install chromium webkit`.
- Branch `v3` from main.
- Read `docs/next-session.md` and `CLAUDE.md`.
- I orchestrate; builders (sonnet) do the code, and none of them push.
- During building, builders only run typecheck, lint and build. They write tests but don't run them.

## New layout of tools: 6 groups, about 26 tools
| Group | Tools |
|---|---|
| Pages and files | Merge, Split, **Pages** (organize, rotate, extract, add blank, remove blank), Pages per sheet |
| Convert | Images to PDF, **Convert PDF to…** (Word, Excel, PowerPoint, Markdown, Text, Images), Extract images |
| Edit | Edit PDF, Page numbers and headers, Watermark, Crop, Bookmarks, Metadata |
| Fill and sign | Fill forms, Create form, Sign, Flatten |
| Protect | **Password** (add or remove), Redact, Photo clean, Safety scan |
| Fix and check | Compress, Repair, OCR, Compare, Accessibility check |

Workflows (built-in and the user's own) sit in a row at the bottom of home.

## Phase 0: shared foundations (one builder, done first)
- **Tool types** (`src/tools/types.ts`): the new groups, plus four new fields:
  - `hidden`, for tools that only run as workflow steps
  - `aka`, other names search should find
  - `Ctx.params`, preset options passed in the link
  - `remember`, whether the tool keeps last-used settings
- **Tool list** (`src/tools/index.ts`): rewrite the list. New ids are `pages`, `convert`, `password`; the Pages tool's code goes in `src/tools/page-editor.ts`, because `pages.ts` is already a helper file and will be renamed `pagehelp.ts`.
- **Old links** (`src/tools/aliases.ts`): maps old ids to the merged tool plus a preset, e.g. `pdf-to-word` → `convert?to=docx`, `protect` → `password?do=add`, `rotate` → `pages?do=rotate`. Recently-used tools also read through this.
- **Settings by name** (`src/core/optsnap.ts`): the code that reads a tool's settings, moved out of `wf-custom.ts`. It saves each setting by name instead of by position.
- **Workflow format v2** (`src/tools/wf-store.ts`): steps are stored by name. A fixed `LEGACY_KEYS` table reads v1 flows and v1 export files, and its unit test is written before any options panel changes.
- **CSS class list:** agreed up front so later builders use the same names.

## Phase 1: four builders in parallel, each owning different files
**A. Merged tools**
- `convert.ts` reuses the run code from the `pdf-to-*` files, which become format modules.
- `password.ts` reuses `protect` and `unprotect` the same way.
- `page-editor.ts` builds on `ui/pagegrid.ts`. Toolbar: rotate, delete, keep selected, insert blank, find blank pages (`ops/blank.ts`).
- `ops/assemble.ts` learns to insert a blank page.
- Split moves to `pagesel.ts`, so pages are chosen the same way everywhere.
- `rotate` and `add-pages` stay as hidden workflow steps.

**B. Workbench and tool page**
- **Tool page** (`ui/workspace.ts`):
  - One intro line only; the "how" line moves to the static pages.
  - Options stay hidden until a file is added.
  - The "More settings" box with its single checkbox is removed; that checkbox moves to Settings.
- **New `core/bench.ts`, memory only:**
  - Each run commits a new version of the working file.
  - Undo, a history list, and size before → after.
  - "Continue with" keeps the same file.
  - Merge's result becomes a new working file.
  - Non-PDF outputs go into an Outputs list instead of replacing the file.
  - Above the memory limit (`core/memguard.ts`), the oldest middle versions are freed; the original is always kept.
- **New `ui/benchbar.ts`:** the bar showing the working file, History and Undo.
- **New `ui/preview.ts`:** a preview for every kind of output.
- **New `core/optmemory.ts`:** remembers last-used settings per tool, with a Reset link. Passwords are never kept, and Sign, Redact and Fill opt out.
- **"Save these steps as a workflow"** from history.
- **File list** (`ui/filelist.ts`): sort A–Z and "Add more".

**C. Shell and home**
- **Home** (`ui/home.ts`):
  - Remove the second search box and its chips; the palette becomes the only search.
  - Drop zone with "Try a sample PDF".
  - Recently used tools.
  - The catalogue becomes a compact 6-column list (two-column titles on phone).
  - Once a file is loaded, home becomes the workbench, suggesting tools based on what the file is (forms → Fill, locked → Password, scanned → OCR).
- **Page frame** (`index.html`):
  - One-row header; on phone, icons plus a ⋯ menu.
  - A home page that works without scripts, with links to `/tools/<id>/`.
  - Credits card on home only.
  - Slim footer with the studio sign-off on every page.
  - Terms gets its own section.
- **App start-up** (`main.ts`): resolve old links, receive files opened from the operating system, add a Settings dialog.
- **Search palette** (`ui/palette.ts`):
  - Fix `aria-expanded`.
  - Old tool names are searchable.
  - Keys: Ctrl+S save, Ctrl+Z undo, Esc back.
- **Privacy** (`ui/privacy.ts`): one calm seal indicator and one line of copy.
- **Drop zone** (`ui/dropzone.ts`): one Choose button.
- **New `ui/dialog.ts`:** one shared close button, using `<dialog closedby="any">` where the browser supports it.
- **Also:** `seo.ts` keeps the old `/tools/` pages, pointing their button to the merged tool with the preset, and adds pages for the merged tools. The manifest gets `file_handlers` and `launch_handler`.

**D. CSS cleanup**
- Split `style.css` into `src/css/{base,shell,home,tool,results,grid,dialogs}.css`.
- Remove the duplicate rules, dead classes, colour cycling, glow on every card, and the unused `data-daypart` rules.
- Pixel frames stay only on the drop zone, results and dialogs; group names in sentence case.
- Fix the focus ring on the heading.
- Remove the stale `dir:pixel` entry from `budgets.json`.

## Phase 2: per-tool polish (one builder per group, in parallel)
- Add headings to the 12 tools without one.
- Add "why is this disabled" to the 11 tools missing it.
- Make every main button start with a verb.
- Give converters, Password and Compare real "Continue with" suggestions.
- One radio style (`ui/fields.ts`): choice cards when options need explaining, plain radios otherwise, a dropdown only above 5 options.
- Rename "Extra text" to "Chinese, Japanese, Korean text" and move it into Settings; offer it automatically when CJK text is typed.

## Phase 3: quality of life (one builder; nothing fetched)
- **Sharing:** a Share button for results on phones.
- **Long jobs:** an app badge while they run; real progress numbers everywhere.
- **Keyboard:** Space previews a page; Del, Ctrl+A, Ctrl+Z, Ctrl+S and Esc everywhere.
- **Sample PDF:** made on the device, nothing downloaded.

Not doing:
- **Web Share Target:** it would put the user's file on disk.
- **Navigation API:** not needed.

## Phase 4: one test round at the end
- **Update e2e:** the roughly 182 text checks and the old routes. The key test ids stay unchanged.
- **New tests:** old links, workbench and undo, settings saved by name and old workflows still loading, and opening files from the operating system.
- **Run:**
  - `npm run check`, `check:budgets` (main bundle ≤ 20 KB gzip) and `licences`
  - The full e2e in chromium and webkit, including seal, privacy and headers
  - The `visual-check` skill at 375px and desktop, dark and light, compared with the v2 screenshots
  - Axe with 0 violations, 48px tap targets, reduced motion
  - The home page without scripts
- Then `design-review` (up to 3 rounds) and fix failures, re-running only what failed.
- `security-review`, because the manifest, the file-opening code and CSP-adjacent code change.

## Ship
- Squash-merge `v3`, then version 3.0.0 with a CHANGELOG entry and a DECISIONS entry (D40).
- `npm run deploy`, then `smoke:prod`.
- Tag, then GitHub release with `npm run release`.
- Submit the new URLs via IndexNow.
- Update the handoff docs and memory.

## Risks
- **Main bundle size:** new workbench code stays in the tools chunk.
- **Phone memory:** the history cap handles it.
- **Saved workflows:** `LEGACY_KEYS` must be right; it is tested first.
- **Search traffic:** the old `/tools/` pages keep working.
- **A long final e2e run:** webkit and wrangler are known to be flaky; re-run only failures.

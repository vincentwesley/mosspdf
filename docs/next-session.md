## Status
- Status: In review
- Updated: 2026-12-24
- This session (24 Dec, builder): the three open drafts (#43 Firefox test crashes, #44 and #45 new tools) and the Dependabot group are now one draft, so Vin merges once.
- Earlier: draft PR #45 into #44's branch: **Bates numbers** across several files in Page numbers (plan `docs/bates-plan.md`, D45), **Check signatures** (`#/verify`, D46: RSA, RSA-PSS, ECDSA via WebCrypto; save the signed version), **PDF to Excel** tables per block and wrapped cells joined (D47), **Translate** in Convert with Chrome's built-in translator (D48, desktop Chrome/Edge only). Also the Firefox axe crash in read.spec fixed (#43's waitFor pattern). Earlier today in #44: Read and annotate, Scan to PDF, Document to PDF, Save to the same file. Budgets: boot JS 17.0 KB gzip (17,359 of 17,408 bytes, no room left for another home row), raw JS 3320 KB.
- Also (24 Dec, builder): the Release run installs from the lockfile alone, without a cache (found by zizmor).
- Next step: Vin merges #45 into #44's branch, then #44 into main, then runs Release. BIG-ROADMAP is built through v4.2; what's left is "later" (UI languages, an owner decision; edit text in place, XL). Another home row needs boot JS room first (trim index.ts rows or raise main-gzip, D46).
- Waiting on Vin: add the two Cloudflare secrets and run Release (from 22 Dec); review and merge draft #45, then #44.

> Update at the end of any session that changed state. Keep it lean.

## Status
- Status: In review
- Updated: 2026-12-21
- This session: large-model check of IFC to PDF (draft PR into the IFC branch, #38). A 61 MB model (24 storeys, 59,424 elements, 5,400 rooms, made by `scripts/cad/make-large-ifc.py`) took about 3 minutes to lay out because every storey re-meshed the whole model; storey plans now cut only the elements crossing the plane, from the meshes already read: read 10 s, layout 2.5 s, PDF 1.3 s (95 pages), same drawings. Earlier (17 Dec): IFC to PDF itself, notes in `docs/cad-bim-plan.md` section 6.
- Next step: Vin merges the v3 stack, then the CAD stack from the top down (IFC PR, #37, #36, #35, #34).
- Waiting on Vin: merges, and the CAD decisions in the Duet Mailbox (home page link, no GPL DWG library).

Continue work on **MossPDF** (repo `vincentwesley/mosspdf`, public). Live: https://mosspdf.pages.dev. Owner handed the project over fully: decide and do, never stop to ask; owner-only items go in `docs/NEEDS-VIN.md`.

## Status
- Status: In review
- Updated: 2026-12-14
- This session: v3.1 + two design passes on draft PR #30 (into `v3`). Pass 1: fixed v3.1's CI failures, page cards with four buttons and a More menu, two cards a row on phones, grouped page toolbar with a selection bar, quieter tray, clearer error rows, one type scale, saved-data key test. Pass 2: home with a bigger drop zone, six popular tool cards and grouped tool panels; suggestions as cards; clear working / error / done states on tool pages; motion only without reduced motion. Saved-data keys unchanged.
- Next step: Vin merges PR #30 into `v3`, then ships PR #27 (v3 + v3.1) with the ship flow below.
- Waiting on Vin: review and merge PR #30, then PR #27; deploy and release.

## Before anything
1. Work in `C:\Coding Projects\mosspdf`. Read this file, `docs/HANDOVER.md` (section 3 = next ideas), `docs/DECISIONS.md` (D12 tools, D14 seal, D20-D28 latest).
2. Node 24. If `node_modules` is missing: `npm ci --ignore-scripts`, then `npm run pw -- install chromium firefox webkit` (npm ci wipes the project-local browsers).

## How to work here
- **Cloud ship (no clone):** merge to main, then Actions > Release > Run workflow (branch main), or push a `v*` tag on main that matches package.json. It runs check, budgets, licences, `npm run deploy`, waits for the live page, `smoke:prod`, `npm run release`, an annotated tag and `gh release create`. Needs repo secrets `CLOUDFLARE_API_TOKEN` (Account > Cloudflare Pages > Edit) and `CLOUDFLARE_ACCOUNT_ID`. It stops before deploying if the tag points elsewhere or the release exists.
- **Ship flow** (local, allowed without asking): branch → builders (worktrees for parallel work) → review → `code-review` low + security review (if user input, network, CSP) → `ALLOW_ACTIONS=1 git push` → `gh pr create --body-file` → wait for CI (`gh pr checks N --watch`; right after push it can report "no checks"/pending, so wait ~60 s first) → `gh pr merge N --squash` → `npm run deploy` → `npm run smoke:prod` → `npm run release` → `git tag -a vX.Y.Z` + push tag → `gh release create vX.Y.Z release/mosspdf-vX.Y.Z.zip --notes-file` → update CHANGELOG/HANDOVER/this file → docs-only push with `[skip ci]`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; PR bodies end with the Claude Code line. Identity: `vincentwesley` noreply. Never force-push or rewrite main.
- **Deploy**: classic Cloudflare Pages project `mosspdf` (`wrangler pages deploy dist --project-name mosspdf --branch main`, D23). Never pass `--force` again. Local e2e serves dist with `wrangler dev -c scripts/wrangler.dev.jsonc` (config kept out of the root on purpose). Old workers.dev addresses are redirect Workers (outside the repo).
- **Checks**: `npm run check` (typecheck, lint, unit, build), `npm run check:budgets`, `npm run licences`; e2e per touched spec, always with a cap and your own port: `PH_PORT=48xx timeout 1300 npm run test:e2e -- <spec> --project=chromium --project=webkit --global-timeout=1200000`. Local config already caps: 2 workers on Windows, 60 s per test, 40 min globalTimeout, and `scripts/pw.mjs` kills the whole tree (wrangler, workerd, browsers) on exit/Ctrl-C and after a 50 min watchdog (`PW_WATCHDOG_MIN`). Full 5-project matrix runs in CI. Screenshots: `e2e/screens.spec.ts` writes `qa-output/screens/`.
- **Worktrees**: `git worktree add -b X .worktrees/X main`, then a node_modules junction (PowerShell `New-Item -ItemType Junction -Path .worktrees\X\node_modules -Target <repo>\node_modules`). Give each builder its own `PH_PORT` (4831, 4832...). Remove ONLY with `powershell -File scripts/worktree-remove.ps1 X` (plain `git worktree remove` or `gh pr merge --delete-branch` wipes the shared node_modules).
- **Leftover servers**: a killed e2e run can leave `wrangler dev` (node + workerd) running and lock the folder. Find it by command line (`Get-CimInstance Win32_Process`) and `taskkill /PID <pid> /T /F` that tree only. Never kill node.exe broadly; never touch port 4397.
- qpdf CLI for tests: `tools/qpdf/*/bin/qpdf(.exe)` (gitignored), then `QPDF_BIN`, then PATH.
- Icons: free Pixelarticons set (MIT) via `npm pack pixelarticons` into the scratchpad; glyph path data goes in `src/ui/toolicons.ts`.

## Architecture in one breath
- Tools: light row in `src/tools/index.ts` (main bundle: home, palette, routing) + module `src/tools/<id>.ts` registered in `src/tools/all.ts` (pre-seal tools chunk, D25) + icon in `src/ui/toolicons.ts`. Ops are pure functions in `src/ops` run in the ops worker (`src/workers/ops.worker.ts`) and in Node tests.
- Seal (D14): engines, fonts, wasm and the tools chunk load BEFORE the page locks itself; e2e fails on any request after the seal. Optional heavy data (OCR languages D21, CJK fonts D24/D30) loads only when switched on, via reload.
- Shared UI: `ui/workspace.ts` (intake, options, action bar, result card with preview + "Continue with"), `ui/pageview.ts` + `ui/boxlayer.ts` (sign, edit, redact), `ui/fields.ts` (`radioGroup` with `about` = choice cards; flex not grid on fieldsets, WebKit).
- Text: `ops/ufont.ts` `pickFont` (Helvetica → Noto Sans → Chinese font when on), client gate `core/winansi.ts` `badChars`.

## Current state
- **2026-12-14 (cloud):** branch `claude/project-thread-moucj1` = `v3.1` merged with `v3` + fixes + design pass, draft PR #30 into `v3`. All 5 CI projects green on it. Saved data rule (Vin): storage keys from earlier versions must keep working; `tests/storage-keys.test.ts` lists them. CI uploads desktop Chromium screenshots as the `screens-chromium` artifact.
- **RESUME HERE (local copy deleted 2026-12-04; re-clone):**
  - **v3.0.0:** PR #27 (branch `v3`), all known CI failures fixed and pushed (474fe3c). Check `gh pr checks 27`. If green, follow the ship flow: squash-merge, deploy, `smoke:prod`, release, tag v3.0.0, GitHub release, IndexNow.
  - **v3.1:** branch `v3.1` pushed. It has C (thumbnails), A (viewer) and B (sorting) merged at 768cef0, compile-checked only; e2e not run yet (`viewer.spec`, `sorting.spec`). Plan `docs/V3.1-PLAN.md`, roadmap order `docs/BIG-ROADMAP.md`. After v3 merges, rebase v3.1 onto main, run its test round, ship as 3.1.0.
- **v3.0.0 (2026-12-04, D40):** file-first workbench, 26 tools in 6 groups (convert/password/pages merged, old ids aliased), calm style, settings dialog, QoL. Plan `docs/V3-PLAN.md`, contracts `docs/V3-CONTRACTS.md`. Local test round done: unit 414 green, e2e chromium green per spec, webkit green on shell/home + tools specs, visual-check 0 axe violations, security review (password-memory fix 387284b). Shipped via PR from branch `v3`; CI runs the 5-project matrix.
- qpdf for local tests: portable build at `~/tools/qpdf/qpdf-12.4.2-msvc64/bin` (put it on PATH; `gh release download v12.4.2 -R qpdf/qpdf -p qpdf-12.4.2-msvc64.zip`); the winget installer needs admin.
- **v2.0.0 released (2026-11-26):** https://github.com/vincentwesley/mosspdf/releases/tag/v2.0.0 (live until v3 ships).
- v2.0 contents (D39): static `/tools/<id>/`, `/help/`, sitemap.xml, robots.txt and JSON-LD (`seo.ts`); design pass (tray in a tool lists only unused files, no "Saved %" on conversions, workflow step layout, phone file rows); engines load after the tool view paints (`first` engine flag; OCR reads its boot route at module start); CLS fix. Lighthouse in PERF.md (96-100 perf, 100 a11y/BP; app SEO 92 only because the sealed page can't fetch robots.txt).
- Fresh-clone acceptance (Linux cloud, 5 projects): all automated IDs pass; the only failures were the OCR scene (fixed) and wrangler dev transfer glitches (`ERR_INCOMPLETE_CHUNKED_ENCODING`) under 3 workers, which pass on rerun.
- 36 tools + 4 workflows (the "44 tools" in older notes was a miscount). Earlier: v1.12 fill and sign (D38), v1.11 conversions (D36-D37), v1.10 workspace (D34-D35), v1.9 quality (D33).
- Roadmap to 2.0 is complete. Next ideas: HANDOVER section 3, plus owner decisions in ROADMAP (UI languages, custom domain, certificate signing).
- Budget: main bundle 17.4 KB gzip of 20; `.gz` 25.7 MB of 27 (opt-in OCR languages).
- Cloud sessions: Node 24 isn't preinstalled (download the linux-x64 tarball from nodejs.org into the scratchpad and put it first on PATH); `scripts/pw.mjs` uses project-local browsers, so run `npm run pw -- install chromium webkit` after `npm ci`; Firefox also needs `sudo npx playwright install-deps firefox`.

## Known gaps
- Translate (D48) is tested with a stand-in Translator only; a real desktop Chrome run with a real language pack hasn't been done.
- Check signatures (D46) can't say whether a certificate is trusted, doesn't check timestamps or revocation, and refuses password-protected signed PDFs.
- CI webkit install fixed in v1.11 (retry waits for the orphaned apt-get).
- Local full e2e (chromium + webkit, ~20 min) can be stopped by Claude Code when the PC runs low on memory; run per-spec locally and let CI do the full matrix if that happens.
- wrangler dev sometimes truncates a big asset under parallel load (`ERR_INCOMPLETE_CHUNKED_ENCODING`), so the seal never lands and that test fails; rerun it.
- Local e2e hang (webkit stall, WebKitWebProcess left behind): root cause not pinned down; made un-silent by the caps above. If a run is killed anyway, check for leftover `WebKitWebProcess`/`workerd` by command line before re-running. Heavy unit suites (compress, pwd) now have a 180 s test timeout for loaded machines.
- Firefox offline test skipped (setOffline broken with service workers); keyboard-only tests skip on touch projects.
- Repair uses about 3x the file size in memory (no streaming output in this qpdf build).
- Logo drag-hint test (`e2e/logo.spec.ts`) is occasionally flaky on webkit (passes on retry).
- Firefox CI: a web-first `expect()` right before an axe check on a page with files or images crashes the Firefox page ("Page crashed"). Use `locator.waitFor()` (with `filter({ hasText })` for text) before `checkA11y` instead. 2026-12-22: the last four such spots (home workbench, photo, unprotect error, compare) switched; before that, about 1-2 crashes per Firefox run since November.

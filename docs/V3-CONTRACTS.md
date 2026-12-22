# V3 contracts (Phase 0)

## Groups (`src/tools/types.ts`)
`GROUPS` in display order, sentence case; `ToolDef.group` / `ToolMeta.group` hold the label:
`Pages and files`, `Convert`, `Edit`, `Fill and sign`, `Protect`, `Fix and check`, `Workflows` (own row at the bottom of home).
`GROUP_ID` maps label to id: pages, convert, edit, fill, protect, fix, workflows.

## ToolMeta (`src/tools/index.ts`)
`id, title, blurb, group, next` plus `hidden?: true` (routable and a workflow step, not on home or in the palette; `CATALOG` skips it), `aka?: string[]` (search terms, old names; used by `core/toolsearch.ts` and the palette), `remember?: false` (no last-used settings memory; set on sign, redact, password). Read it with `toolById(id)`; `ToolDef` does not carry these.
Legacy hidden rows (organize, extract, remove-blank, pdf-to-*, protect, unprotect) stay until the merged tools replace their modules; delete row, module, `all.ts` entry and alias target check together. `rotate` and `add-pages` stay hidden for good (workflow steps). `next` lists may still hold old ids: `nextTools` resolves them through aliases. New ids `pages` (module `page-editor.ts`), `convert`, `password` are placeholders until Phase 1A.

## Ctx.params
`ctx.params: URLSearchParams` from the route query at view creation (`#/convert?to=docx` gives `to=docx`). Empty in workflow step contexts. Untrusted: validate against an allow-list. Presets: convert `to` = docx|xlsx|pptx|md|txt|images; password `do` = add|remove; pages `do` = rotate|extract|blank|find-blank.

## Aliases (`src/tools/aliases.ts`, main bundle)
`resolveAlias(route)` ("protect" gives "password?do=add"; query kept). `main.ts` rewrites the hash with `history.replaceState` before routing. Recents map through it (`core/recent.ts`). Table: pdf-to-word to convert?to=docx, pdf-to-excel xlsx, pdf-to-ppt pptx, pdf-to-markdown md, pdf-to-text txt, pdf-to-images images; protect to password?do=add, unprotect do=remove; organize to pages, rotate do=rotate, extract do=extract, add-pages do=blank, remove-blank do=find-blank. Workflows call modules via the registry, not the route, so they are unaffected.

## optsnap (`src/core/optsnap.ts`)
`snapKeyed(root): Record<string, string|boolean>`; `restoreKeyed(root, vals): string[]` (keys that could not be applied; fires `change`/`input`). Key = radio `name` (value = checked radio's value), else `data-key`, else `id`. Password, file and button inputs and keyless controls are skipped. Panels must give their controls stable ids and radio names; renaming one orphans saved settings.

## Workflow format v2 (`src/tools/wf-store.ts`)
`FlowStep { tool, vals: Record<string, string|boolean> }`. Export `{format:"mosspdf-workflow", version:2, ...}`. v1 (positional arrays; stored and exported) is read through the frozen `LEGACY_KEYS` (never edit it) and rewritten as v2 on the next save. A restore that misses keys toasts `N setting(s) in "<flow>" was/were reset`. Tests: `tests/core/wf-store.test.ts`.

## CSS class names (agreed for the split)
- shell: `.top`, `.top__*`, `.foot`, `.signoff`
- home: `.home`, `.home__drop`, `.home__recent`, `.cat`, `.cat__group`, `.cat__item`
- tool: `.view`, `.view__head`, `.bench`, `.bench__*`, `.opts`, `.actionbar`
- results: `.res`, `.res__*`, `.preview`
- grid: `.pg*`
- dialogs: `.dlg`, `.dlg__close`
Existing `data-testid`s stay unchanged.

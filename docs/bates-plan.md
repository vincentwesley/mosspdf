# Plan: Bates numbers across several files (BIG-ROADMAP v3.4 "small wins")

Written 2026-12-23 before building. Bates numbers are the stamp a legal or records team prints on every page of a set of documents so any page can be cited: a prefix and a zero-padded number that **keeps counting from one file to the next** (ABC000001 to ABC000057 across three files), usually bottom right.

## Why it needs a plan
Page numbers already runs a batch (`batch: true`): the workspace calls `run` once per file with the same options, and every file starts again at the start number. Bates numbering breaks three things that batch takes for granted:

1. **Each file must know where the one before it ended.** `run` sees only the current file (`ctx.file`), not its place in the list.
2. **No gaps.** Today a file that fails is skipped and the rest go on. With Bates numbers that would leave a hole (or, if counting followed the results, numbers that don't match the files). A locked (password) file isn't "ready", so it would silently drop out of the count too.
3. **People want the record.** The usual companion is an index: which file got which range. And files are often renamed to their range (ABC000001-ABC000010.pdf).

## Design
**One tool, a second mode.** Page numbers and headers gets a "What to print" choice: Page numbers (as today, the default) or Bates numbers. Bates mode shows Prefix, Digits (default 6), Suffix and the shared Start, position, size, margin, mirror and pages controls. Page numbers mode is unchanged, so saved settings and custom workflows keep working (new controls only add keys; `LEGACY_KEYS` is frozen and not touched).

**The op stays per file** (`addPageNumbers` in `ops/stamp.ts`), with two new options:
- `pad`: zero-pad `{n}` and `{total}` to this many digits (1 to 12).
- `lastNumber`: what `{total}` shows (the last number of the whole set, not of this file).
The tool builds the text as prefix + `{n}` + suffix and passes `startAt` = start + pages numbered in the files before this one. Counting is worked out ahead from each file's page count and the page choice, so it doesn't depend on run order or results.

**Workspace, small and generic** (`ui/workspace.ts`, tools chunk, not boot code):
- `ctx.batch`: `{ index, files }` while a batch runs, so a tool can see the whole list.
- `ToolDef.batchStrict(ctx)`: when true, the first file that fails stops the batch with one error and nothing to download ("Bates numbers have to run without gaps").
- `ToolDef.afterBatch(ctx, results)`: extra results once every file is done (the index).
- `summary` may return "" to keep the default size line.

**Rules the tool enforces:**
- Every PDF in the list must be ready: a locked or broken file blocks the button with "Unlock or remove <name> first: Bates numbers count every file."
- Numbers follow the order of the file list (said under the options).
- Prefix and suffix: up to 40 characters, same character check as the custom text, no `{` or `}`.
- Start: a whole number, 0 or more.
- A number longer than the digits just grows (ABC1000000); the summary says when that happened.

**Extras (Bates mode only):**
- "Name each file by its numbers": result names become `ABC000001-ABC000010.pdf` (characters a file name can't hold become "_").
- "Add an index (.csv)" with two or more files: File, Saved as, First number, Last number, Pages. Cells that start with `= + - @` or a tab are prefixed with `'` so a spreadsheet never reads them as formulas.
- The result card says "Numbered ABC000001 to ABC000057 across 3 files."

**Workflows:** a custom workflow runs a step per file with its own stand-in context (no `ctx.batch`), so in a workflow each file starts at the start number. That's said in the Bates help line; the index and renaming don't apply there.

## Not doing
- Bates on a merged file: Merge first, then number one file (already possible).
- Different prefixes per file, or a "volume" number between files.
- Bates numbers inside the page grid preview.

## Tests
- Unit (`tests/ops`): `pad` and `lastNumber` in `addPageNumbers`; the pure helpers (`batesText`, `batesRanges`, `batesCsv`, safe names) in `tests/core`.
- e2e (`e2e/bates.spec.ts`): three PDFs in, numbers carry on across files, renamed results, the index content, a locked file blocks the button, Page numbers mode still prints as before.

# Plan: the interface in other languages (2026-12-24)

Not started. Vin's roadmap lists this for "later"; building it is his call (see "Decide first"). Documents in any script already work today: OCR, Chinese, Japanese and Korean text, Translate. This plan is about the buttons and messages.

## What there is to translate
Measured on 24 Dec: about 1,600 different strings and templates, 76 KB of English, in `src/tools`, `src/ui`, `src/core` and `src/ops`, plus the help and tool pages that `seo.ts` writes. Three things make it more than a word list:
- **Messages come from workers too.** Ops build finished sentences (`PdfError`, warnings, Repair's list of actions).
- **Sentences with numbers.** `plural(n, one, many)` is English-only: Chinese and Malay have one form, other languages up to six.
- **Tests read English.** Most browser tests look for exact English text.

## How strings load, with the seal in place
1. **English stays in the code.** `t("Add a PDF first.")` returns its own text when no language is loaded. The English text is the key, so English users download nothing new and a missing translation shows English, never a blank.
2. **One file per language**, `/assets/lang-<code>-<hash>.json`, roughly 30 KB compressed. The choice is kept in localStorage (`ui-lang`). At boot the file is fetched with the other engines, **before** the page seals itself, exactly like the optional Chinese font (D24). Changing the language reloads the page, because a sealed page can't fetch.
3. **First paint:** `theme-init.js` sets `<html lang>` from the stored choice, and the static home text stays English until the view renders. Boot code may grow by at most 0.3 KB: today 15.7 of 17 KB.
4. **Workers** get the same file in their `init` message. Error codes stay as they are; only `message` changes.
5. **Numbers:** `plural()` becomes `Intl.PluralRules` plus the forms in the language file. Dates and numbers use the chosen language, not the browser's.
6. **Offline:** language files are left out of the precache and kept by `sw.js` the first time they load (its `keep` list), as OCR data is. After one visit in a language, the app works offline in it.
7. **Privacy:** the language is never sent anywhere, and nothing is guessed from the browser. One line in Settings may offer it: "Bahasa Melayu tersedia".

Nothing about the CSP changes: the files are data from our own site.

## Which languages
Singapore's four official languages are the natural set, and each has a cost:

| Language | Why | Watch out for |
|---|---|---|
| English | today | |
| Simplified Chinese (zh-Hans) | widest use after English | Space Grotesk and Silkscreen have no Chinese: use the system font, don't ship 6 MB for the interface |
| Malay (ms) | same alphabet, so no font work | text runs about 20% longer: check buttons at 320 px |
| Tamil (ta) | completes the four | system font; tall glyphs need more line height; words are long |

Start with **Malay**: it proves the machinery with no font questions. Then Chinese, then Tamil. Right-to-left languages are out of scope: the page viewer, stamps and drag handles assume left to right.

## Who translates
- Machine drafts are fine to start from, but a person who reads the language must check them before they ship. Safety texts need it most: redaction, signatures, "the original is not changed". A wrong sentence there can cost someone.
- Until then the language is marked "Draft" in Settings.
- The privacy and terms pages stay in English, with a line saying the English text is the one that counts.

## Steps
1. Extraction: wrap strings in `t()`, and a script `npm run i18n` that lists every key and fails on a new string that isn't wrapped. (M)
2. Loader, Settings entry, plural and date helpers, worker messages. (M)
3. Malay, checked by a reader. (S)
4. Chinese, with system fonts. Then Tamil. (S each)
5. Help and tool pages per language at `/ms/tools/...`, with `hreflang` links. Only if someone uses the languages. (M)

## Tests
- **Unit:** each language file has every key, no extra ones, and the same `{placeholders}` as the English; plural forms match what `Intl.PluralRules` asks for.
- **Made-up language (`qps`):** a test build where every string gets accents and grows by 40%. One browser run over every tool at 320 px catches cut-off text and strings that were never wrapped.
- **Seal:** the existing fixture fails on any request after the seal, so choosing a language and running a tool covers it.
- **Offline:** extend `e2e/offline-tools.spec.ts` with one language.
- **Accessibility:** `lang` on `<html>` is right (WCAG 3.1.1), axe on three pages per language.
- English tests stay unchanged: they run with no language chosen.

## Decide first (Vin)
- Do it at all? It adds a check to every new feature from then on.
- Who reads the drafts? Without a reader for a language, leave that language out.

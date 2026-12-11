# mosspdf

MossPDF: Vite + TypeScript app, house style kit, runs entirely in the browser.

## Rules
- Read `docs/next-session.md` first; update it when state changes.
- Node 24, npm only, commit `package-lock.json`, install with `npm ci --ignore-scripts`. No install-time scripts.
- Checks that must stay green: `npm run typecheck && npm run lint && npm test && npm run build && npm run test:e2e` (check = typecheck + lint + unit + build)
- House rules from the root CLAUDE.md apply (MIT, no secrets or personal data in tracked files, one git identity).
- Dark is the default; light only via the toggle. Reuse hs- classes from src/tokens.css.
- Keep public/_headers strict: no inline scripts, no third-party hosts.

## Progress notes (every session)

Before a session ends, update `docs/next-session.md`. Both of Vin's Claude accounts start from it, and his project tracker is synced from it each day. Keep a `## Status` section at the top of that file with these five lines, current and short:

- Status: one of Next, Planning, Building, In review, Shipped, Paused
- Updated: the date (YYYY-MM-DD)
- This session: what changed
- Next step: the single next thing to do
- Waiting on Vin: anything only Vin can do, or "nothing"

Commit it with the session's work. Skip this only when the session changed nothing.

## Done when

Live at a public URL, installable offline, merging, splitting, reordering, rotating and compressing PDFs with no network access, plus the risky-elements scan, with a README.

Once this is met, the project is finished: don't add features or polish, only fix real bugs.

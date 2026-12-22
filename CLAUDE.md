# mosspdf

MossPDF: Vite + TypeScript app, house style kit, runs entirely in the browser.

## Project sheet (every session)
Vin's rule: "whenever we work on anything, the project sheet is always up to date. At the end of every session, before you report, update that project's row in its source tab (Focus Projects, Autopilot Projects or IRL & Robotics): status, next step, open PRs and progress toward Done when. Never edit the Now or Shipped & Upkeep tabs."

## Rules
- Read `docs/next-session.md` first; update it when state changes.
- Node 24, npm only, commit `package-lock.json`, install with `npm ci --ignore-scripts`. No install-time scripts.
- Checks that must stay green: `npm run typecheck && npm run lint && npm test && npm run build && npm run test:e2e` (check = typecheck + lint + unit + build)
- House rules from the root CLAUDE.md apply (MIT, no secrets or personal data in tracked files, one git identity).
- Dark is the default; light only via the toggle. Reuse hs- classes from src/tokens.css.
- Keep public/_headers strict: no inline scripts, no third-party hosts.

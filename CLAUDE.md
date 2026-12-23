# Funding Tracker

@AGENTS.md

Collects AI and Voice AI startups that raised pre-seed or seed rounds in the last 6 months
in Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada and Australia.

Flow: a script on the owner's computer collects funding news, an AI model filters the
articles and extracts details, the script saves results to Supabase, and a Next.js
dashboard on Vercel reads the database live with filters. Collection is run by hand, one
time. Do not add a daily job, cron or GitHub Actions.

## Folders

- `src/app` dashboard pages
- `src/lib` dashboard code, including Supabase clients (`src/lib/supabase/`)
- `scripts` collection scripts, run with npm commands on the owner's computer
- `shared` types and constants used by both (countries, stages, categories)
- `supabase/migrations` SQL files, run by hand in the Supabase SQL editor

## Commands

- `npm run dev` / `npm run build` dashboard
- `npm run lint` / `npm run typecheck` checks
- `npm run check` checks `.env.local` and that every table can be reached
- `npm run probe:gdelt` test queries against the GDELT DOC 2.0 API; saves raw results to `data/`, writes nothing to the database

Scripts run with Node's built-in TypeScript support (Node 22.18 or later), so imports inside
`scripts/` and `shared/` use relative paths with the `.ts` extension, `import type` for
types, and no TypeScript-only syntax such as `enum`.

## Rules

### Git
- Never run git add, git commit or git push. Never create branches or pull requests. The owner does all git work.
- At the end of every task, give one commit message in a code block: a short title, then 2-4 bullet points.

### Work style
- Do only the step asked for. Do not start the next step.
- Run lint, type check and build before saying a step is done. Report failures honestly.
- Ask before adding a large dependency or changing the database structure.

### Secrets
- AI_API_KEY and SUPABASE_SECRET_KEY are used only inside `scripts/`. Dashboard code must never import from `scripts/` (ESLint blocks it in `src/` and `shared/`).
- Never print, log or hardcode a key. Never put collected data in the repo (`data/` is git-ignored).

### Data quality
- Never guess a value. Use null when the source does not say it.
- Every funding round needs a source URL (a `round_sources` row linking it to a `raw_articles` row).
- Check a site's terms and robots.txt before collecting from it. If the terms forbid automation, or cannot be found, stop and ask the owner.
- Never scrape FinSMEs, Crunchbase or LinkedIn. Respect robots.txt and crawl delays.
- GDELT must be credited in the README and the dashboard, with a link to https://www.gdeltproject.org/.

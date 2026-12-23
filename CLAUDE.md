# Funding Tracker

@AGENTS.md

Collects AI and Voice AI startups that raised pre-seed or seed rounds in the last 3 months
(LOOKBACK_MONTHS in shared/constants.ts) in Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada
and Australia, plus investors, accelerators, grants and startup credits.

Flow: `npm run collect` on the owner's computer asks Qwen (Alibaba Cloud Model Studio) to
search the web with its built-in web search, through the OpenAI-compatible Responses API. The
script checks each answer in code and saves results to Supabase; a Next.js dashboard on Vercel
reads the database live with filters. Collection is run by hand. Do not add a daily job, cron
or GitHub Actions.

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
- `npm test` unit tests in `scripts/` (Node's built-in test runner, `*.test.ts`)
- `npm run collect -- --test` 4 sample tasks, prints results, writes nothing. Never run the full `npm run collect` unless the owner asks
- `npm run collect` full collection to Supabase (`--max-searches N`, default 50); resumes from `collect_tasks`

## Collection

- Qwen web search via `client.responses.create` with `tools: [{ type: "web_search" }]` (openai npm package). Sources are `output[].action.sources[].url` on `web_search_call` items. Docs: https://www.alibabacloud.com/help/en/model-studio/web-search
- We do not crawl any website ourselves and never open article pages.
- Code: `scripts/collect.ts`, `scripts/lib/collect/` (tasks, prompts, JSON parsing, source checks, validation, de-duplication, database writes). Keep the tests next to them up to date.
- One task at a time, at most 2 retries, skip tasks marked done, stop at the search limit.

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
- Save an item only if its source URL is among the sources returned by that same search. Count and report rejected items.
- Startups: pre-seed or seed only, announced on a known date inside the lookback. The same startup and stage within 60 days is one round; add the new source to it.
- Keep amounts in their original currency; never convert. Never overwrite a known value; only fill nulls.
- Save everything as unverified. For angels, public professional details only: never a personal email or phone.
- Check a site's terms and robots.txt before collecting from it. If the terms forbid automation, or cannot be found, stop and ask the owner.
- Never scrape FinSMEs, Crunchbase or LinkedIn. Respect robots.txt and crawl delays.

# Funding Tracker

@AGENTS.md

Collects AI and Voice AI startups that raised pre-seed or seed rounds in the last 3 months
(LOOKBACK_MONTHS in shared/constants.ts) in Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada
and Australia, plus investors, accelerators, grants and startup credits.

Flow: `npm run collect` on the owner's computer asks Qwen (Alibaba Cloud Model Studio) to
search the web with its built-in search (`enable_search`), through the native DashScope HTTP API. The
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
- `npm run collect` full collection to Supabase (`--max-searches N`, default 50; `--max-tokens N` per model, default 900000); resumes from `collect_tasks`

## Collection

- Native DashScope API with fetch (`scripts/lib/collect/ai.ts`, `dashscope.ts`). AI_BASE_URL ends with /api/v1. Multimodal models (e.g. qwen4-max) use /services/aigc/multimodal-generation/generation, others /services/aigc/text-generation/generation. Sources are `output.search_info.search_results[].url`. Docs: https://help.aliyun.com/en/model-studio/web-search
- Tests use a fake server only. Never call the real API unless the owner asks for that step.
- We do not crawl any website ourselves and never open article pages.
- Code: `scripts/collect.ts`, `scripts/lib/collect/` (tasks, prompts, JSON parsing, source checks, validation, de-duplication, database writes). Keep the tests next to them up to date.
- One task at a time, at most 2 retries, at most 1 call per second, skip tasks marked done, stop at the search limit.

## Zero cost (must spend nothing)
- Search only with `enable_search: true` and `search_options` { search_strategy: "max", forced_search: true, enable_source: true }. Never `search_strategy` "agent" or "agent_max", never the `web_search` tool, never any `tools` list: all are paid. `assertFreeRequest` checks every request; keep `guards.test.ts` passing.
- Collection refuses to run from 9 January 2027 (UTC+8); free search ends 10 January 2027 (UTC+8).
- On HTTP 403 `AllocationQuota.FreeTierOnly` move to the next model; when all are used up, stop and leave tasks pending.
- `--max-tokens` per model holds across runs (`model_usage` table for full runs, `data/collect-test-usage.json` for --test).
- Do not add anything that could be billed without asking the owner first.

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

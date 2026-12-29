# Funding Tracker

@AGENTS.md

Collects AI and Voice AI startups that raised pre-seed or seed rounds in the last 3 months
(LOOKBACK_MONTHS in shared/constants.ts) in Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada
and Australia, plus investors, accelerators, grants and startup credits.

Flow: `npm run collect` on the owner's computer asks Qwen (Alibaba Cloud Model Studio) to
search the web with its built-in search (`enable_search`), through the native DashScope HTTP API. The
script checks each answer in code and saves results to Supabase; a Next.js dashboard on Vercel
reads the database live with filters. Collection (`npm run collect`), verify and the imports are
run by hand. The only scheduled job is `.github/workflows/weekly.yml` (weekly and manual), which
runs `npm run auto`. Do not add other jobs, crons or workflows.

## Folders

- `src/app` dashboard pages
- `src/components` dashboard client components
- `src/lib` dashboard code, including Supabase clients (`src/lib/supabase/`)
- `scripts` collection scripts, run with npm commands on the owner's computer
- `shared` types and constants used by both (countries, stages, categories)
- `shared/lib` code used by both the scripts and the dashboard's server: AI calls, guards and model use (`collect`), website rules (`verify`), qualify, directory claims, CSV. It never creates a database client: the caller passes one in. Client components may import only pure parts of it (`csv.ts`)
- `supabase/migrations` SQL files, run by hand in the Supabase SQL editor

## Commands

- `npm run dev` / `npm run build` dashboard
- `npm run lint` / `npm run typecheck` checks
- `npm run check` checks `.env.local` and that every table can be reached
- `npm run test:ai` one tiny call per model in AI_MODELS (search and thinking off): OK or FAILED with the reason; records tokens in `model_usage`; exit code 1 if any fails. A real API call: only when the owner asks
- `npm test` unit tests in `scripts/`, `shared/` and `src/` (Node's built-in test runner, `*.test.ts`)
- `npm run collect -- --test` 4 sample tasks, prints results, writes nothing. Never run the full `npm run collect` unless the owner asks
- `npm run collect` full collection to Supabase (`--max-searches N`, default 50; `--max-tokens N` per model, default 900000); resumes from `collect_tasks`. Filters: `--only vc_firms,angels` (task kinds) and `--countries PK,AE` (codes; leaves out global tasks)
- `npm run import:vc` imports `data/vc-seed.csv` (name,country,source_url, optional website) as unverified, unchecked VC firms; skips names already saved or repeated; fills a saved firm's website only when it is null
- `npm run import:sec` imports VC-only advisers (Form ADV 2B(1) = Y) from `data/sec-exempt-advisers.csv` as confirmed by the SEC record; `--dry-run` prints counts and touches nothing. Safe to run twice
- `npm run verify` checks unchecked VC firms on their own websites (`--countries`, `--max-searches N` for website searches, `--max-tokens N`, `--limit N`); resumes by itself
- `npm run export:vc` writes `data/vc-firms.csv` (`--countries`), confirmed firms first, with a "confirmed by" column (SEC record or Firm website)
- `npm run import:voice` imports Voice AI deals from `data/voice-deals.csv` (sets voice_ai 'yes', voice_startups, deal evidence); `--dry-run` prints counts and touches nothing. Safe to run twice
- `npm run scan:voice` looks for Voice AI on VC firms' own websites, in code only (`--countries`, `--limit N`, `--concurrency N` default 8, max 10); resumes by itself
- `npm run export:voice` writes `data/voice-vc-firms.csv`: VC firms with voice_ai 'yes'
- `npm run import:early` imports `data/early-stage-investors.csv` (by header name; never "Fit for us"); `--dry-run` prints counts and touches nothing. Safe to run twice
- `npm run import:directory -- --file data/x.csv --source "name"` imports an investor list (format found from the headers; `--map "name=Header,..."` for others); `--dry-run` prints counts and touches nothing. Safe to run twice
- `npm run import:all` runs import:directory for every known list present in `data/` (`--dry-run` too) and prints one summary
- `npm run import:master` loads the four cleaned lists (`data/1-investors.csv` to `data/4-grants-credits-programs.csv`) into all_investors, all_people, all_companies and all_programs; replaces rows by id, then does refresh:facts. Safe to run twice
- `npm run refresh:facts` calls `refresh_investor_facts()`: matches public.investors to all_investors again and prints matched and unmatched counts. Safe to run again
- `npm run stats` prints investor counts (read only)
- `npm run export:all` writes `data/investors-all.csv`: every investor, with source and check_status
- `npm run scan:fit` finds early stage, AI, B2B and geography on investors' own websites with phrase rules, in code only, no tokens (`--limit N`, `--concurrency N` default 8, max 10); resumes by itself
- `npm run qualify` decides fit_status for investors with early deals, or early stage in an investor list or found by scan:fit, on their own websites (`--limit N`, `--max-tokens N`, `--countries`); resumes by itself. `--redecide` applies the rules to saved evidence (no web, no AI); `--recheck` reads checked investors again, oldest check first
- `npm run export:fit` writes `data/fit-investors.csv`: fit first, then likely, then review, never not_fit
- `npm run fix:websites` sets saved websites that `websiteRejection` refuses to null and resets their voice_checked_at (`--dry-run`)
- `npm run auto` runs qualify, scan:voice, export:vc, export:voice, export:fit in order; stops at the first failure. With CI=true every step prints counts only

## Dashboard

- One page (`src/app/page.tsx`) and `/login`. No sign-up page. `src/proxy.ts` redirects without a login; `getSession` (`src/lib/auth.ts`) checks again in every page, server action and route that reads data.
- Tabs (`?tab=`): all (default), investors, people, companies, programs, and checked, the AI-checked page; its code is `src/lib/investors` and the points below about requirements, evidence and "Enrich with AI" are about that tab only.
- Master tabs: `src/lib/master/` (`lists.ts` columns, filters, order, URL and conditions; `rows.ts` links and CSV; `ai-filters.ts`; `data.ts`) and `src/components/master-browser.tsx`. They read the views master_investors, master_people, master_companies, master_programs and the function `master_menus(list)` from migration `20261229000200` (security invoker, authenticated only). The `search_text` expression and its index, and `fit_rank` and its index, must stay the same text. A new column in a master table goes in `lists.ts` too; a test compares them. The dashboard never writes to these tables.
- The All tab is the list `all` in `lists.ts`. It reads the view `master_all` (a union of the four views) and `master_all_menus()` from migration `20261229000300`. Its search needs each word in match_text or sectors; search_text is there only so the existing trigram indexes are used, and must hold everything match_text holds. Rows are known by source_table and source_id; the side panel reads the record from its own table (`masterRecord`). Check the query plans when you change the view.
- The filters AI, B2B, Geography, Voice AI, Leads rounds, Has early deals, Check status and "Our requirements" of All and Investors read `all_investor_facts` (migration `20261230000100`, which also has the view master_investor_list that the Investors tab reads, and the newest master_all and master_all_menus; the facts are joined after the union, or the index order is lost): one row per all_investors id, filled only by `refresh_investor_facts()` (service_role only). Its rules must equal the view investor_search and REQUIREMENTS in `src/lib/investors/filters.ts`, and master_host and master_name_key must equal `hostOf` and `normalizeName`: change them together. Website host first, then name or other_names; more than one candidate on either side, or same name with another website, stays unmatched. Unmatched and non-investors are "Not stated", never "No". It is a copy: it changes only when refresh:facts runs. The same function saves the menu counts of both tabs in master_saved_menus (master_all_menus and master_investor_menus read it; the master_count_* functions count live), so change the master tables only through import:master or run refresh:facts after.
- Master text filters and AI texts: at most 60 characters. Words of up to 3 letters match whole words only. AI texts must be copied from the question, dates need their year in it, menu values must be in the data.
- `/export` streams a master list in parts of 1,000 rows and breaks off on an error, so a short file is never taken for a full one. Links only through `webUrl`, `mailUrl` and, for program links saved as a plain domain, `domainUrl` (`rows.ts`).
- The AI-checked tab reads the view `public.investor_search` (newest version in migration `20261228000100`; security_invoker, select for authenticated only) with the logged-in user's client. Its patterns must match `shared/lib/directory/claims.ts` and STAGE_PATTERNS: change them together. is_early and is_ai are true or null (not stated); is_b2b is false only for consumer_only. It also reads the fit_scan quotes: after the investor's own columns and deals, before lists. It never reads directory_data rows. The side panel also reads one `investors` row and shows fit_scan as "Website text (not AI-checked)".
- Filters: `src/lib/investors/filters.ts` holds the allowed values, the URL format and the database conditions. "Our requirements" is on unless the URL has view=all. Unknown shows "Not stated", never "No".
- `/export` returns the CSV of all matching rows through `toCsv` (formula protection).
- AI search box (`ai-filters.ts`, `ai.ts`): sends only the question (max 300 characters) and the allowed filters, search and thinking off, max 300 output tokens. Every returned field is checked in code. It never writes a query and never names investors. It tries AI_MODELS in order, also after an error.
- "Enrich with AI": `enrichInvestor` runs `qualifyFirm` and `saveFit` for one investor, same website rules. Not for angels or investors without a website. No bulk button.

## Collection

- Native DashScope API with fetch (`shared/lib/collect/ai.ts`, `dashscope.ts`). AI_BASE_URL ends with /api/v1. Multimodal models (e.g. qwen4-max) use /services/aigc/multimodal-generation/generation, others /services/aigc/text-generation/generation. Sources are `output.search_info.search_results[].url`. Docs: https://help.aliyun.com/en/model-studio/web-search
- Tests use a fake server only. Never call the real API unless the owner asks for that step.
- `npm run collect` does not crawl any website and never opens article pages. Only `npm run verify`, `npm run scan:voice`, `npm run scan:fit` and `npm run qualify` open web pages: an investor's own site, within the limits under Data quality.
- Code: `scripts/collect.ts`, `scripts/lib/collect/` (tasks, prompts, database writes), `shared/lib/collect/` (JSON parsing, source checks, validation, de-duplication). Keep the tests next to them up to date.
- One task at a time, at most 2 retries, at most 1 call per second, skip tasks marked done, stop at the search limit.
- Run order: countries PK, AE, QA, SA, then US, GB, CA, AU; in each, VC firms (3 searches: based there, AI/pre-seed/seed there, VC association or ecosystem portal), angels, accelerators, directories, grants, startups last; global tasks at the end.

## Verify (VC firm websites)

- Code: `scripts/verify.ts`, `shared/lib/verify/` (robots, site-rules, fetcher, pages, website, quotes, answers, verify-firm), `scripts/lib/verify/store.ts`. Tests use a fake local server and a fake model only.
- A missing website costs one free search; directories, news sites, social sites, Crunchbase and LinkedIn are never accepted as a firm's website (nor podcasts.apple.com, open.spotify.com, snapchat.com, carta.com, view.ceros.com, arkpes.com, netagesolutions.com, fiscloudservices.com: `websiteRejection` in `website.ts`; ycombinator.com only for Y Combinator itself, so pass the firm name), and the site must be among that search's results.
- Qwen reads the fetched text with search off. Every answer needs a short quote and page URL; code drops any answer whose quote is not in that page's fetched text.
- confirmed only if all four pass: the site opens, the name matches, a quote shows it invests in startups, a quote or address shows the country. Otherwise needs_review with a clear reason.

## SEC import (`npm run import:sec`)

- Reads the SEC's monthly "Exempt Investment Advisers" CSV (windows-1252, 171 columns), saved by the owner as `data/sec-exempt-advisers.csv`. Code: `scripts/import-sec.ts`, `scripts/lib/import/sec.ts`, `shared/lib/import/websites.ts`. Tests use made-up rows only; never put real SEC rows in the repo.
- Columns are found by header name, never by position; a missing column stops the import. Only name, main office country, website, latest filing date, 2B(1), SEC# and CRD are read: never phone numbers, street addresses or people's names.
- Kept: 2B(1) = Y, main office country is one of our 8, latest filing within 12 months of the newest filing in the file, and a website of its own (first usable host in the cell; never an email, handle, profile page, or a site `websiteRejection` refuses). Repeats by website host or normalized name keep the newest filing.
- Saved as type vc, status unverified, check_status confirmed (the SEC record is the evidence; the website is not opened), source_url `https://adviserinfo.sec.gov/firm/summary/<CRD>`. Saved firms (same normalized name, else same website host): fill nulls only; set confirmed only if not already confirmed. Inserts in batches of 500.

## Voice AI (`import:voice`, `scan:voice`, `export:voice`)

- Code: `scripts/import-voice.ts`, `scripts/scan-voice.ts`, `scripts/export-voice.ts`, `scripts/lib/voice/` (match, scan-site, store, export), `shared/lib/voice/` (evidence, deals). Columns from migration `20261224000300`: voice_ai ('yes', 'not_found', 'not_checked'), voice_startups, voice_evidence (JSON array), voice_checked_at. No AI calls anywhere. Tests use made-up data and a fake local server only.
- import:voice never opens the source URLs. Investors match a saved one by website host first, then normalized name; new ones are type vc ('other' for Y Combinator, Alchemist, Forum Ventures, Antler), check_status unchecked, status unverified. Fill nulls only; evidence and startups are merged without repeats.
- scan:voice follows the same website limits as verify (shared code in `shared/lib/verify/site-rules.ts`), with fewer pages: robots.txt, home, the terms page if linked, the portfolio page if linked. One fetcher per site; only different sites run in parallel; a host gate keeps 2 s between requests to one host.
- Matches, in code only: startups from `data/voice-startups.csv` (match=name: whole name, case-sensitive, or a link to its domain; match=link: only a link, skipped without a domain) and whole-word phrases (voice ai, voice agent(s), ai voice, conversational voice, speech ai, speech recognition, text-to-speech, voice technology). Link domains match by exact host or subdomain.
- A match gives 'yes'; no match gives 'not_found' but never downgrades 'yes'; an unreadable site keeps voice_ai and records the reason in a {kind:'scan'} note. Never change check_status. Save after each firm.

## Investor lists (`import:directory`, `import:all`, `stats`, `export:all`)

- Code: `scripts/lib/directory/` (formats, plan, match, run, store, clean), `shared/lib/directory/` (countries, geography, claims, report). No web, no AI. Tests use made-up rows only.
- Formats: No Warm Intro, Active Pre-Seed, SaaS Angels, directory-investors.csv; the files and source names import:all uses are `KNOWN_FILES` in `formats.ts`. An unknown format needs `--map`.
- Save every real investor, also without stage, AI, B2B or geography. Never drop a row silently: every row is new, updated, unchanged, merged or skipped with a counted reason.
- Never save emails or phone numbers, not even in directory_data (`scrub`, `isContactHeader` in `clean.ts`).
- Firms match by website host, then normalized name. People match by LinkedIn profile, then name; never by website. Two different people with one name (other profile, other country) are never merged: skipped and counted.
- SaaS Angels are people: their company, its website and industry stay in directory_data, never in website or verticals.
- Fill empty fields only; the source is added to directory_source and contact names are added. Never set geo_scope, ai_focus, b2b, fit_status, or check_status (new rows are unchecked). A head office, city or Location is never an investment geography.
- directory_data is `{ "<source>": { format, rows, values } }`: rows are the original rows, values the texts the fit rules read. jsonb changes key order: compare with `canonical`.
- Update batches must have the same columns in every row (`updateBatches`): an upsert writes null for a missing column.

## Scan for fit (`npm run scan:fit`)

- Code: `scripts/scan-fit.ts`, `scripts/lib/qualify/scan.ts` (order, status, saving), `shared/lib/qualify/scan-text.ts` (phrase rules), `shared/lib/qualify/read-site.ts` (pages; shared with qualify). Columns fit_scanned_at and fit_scan from migration `20261228000100`. No AI calls anywhere. Tests use made-up pages, a fake local server and a fake database only.
- Candidates: not angel, a website, fit_status unchecked, fit_scanned_at null. Order: early stage or AI in directory_data, family offices whose notes say "Says it backs startups", vc, the rest.
- Rules work sentence by sentence and save the exact sentence and page_url. The sentence must be about how this investor invests. Questions, negations, news, biographies, quotes from others, portfolio news, offices and emails give nothing; contradicting sentences give nothing. When unsure, save nothing. Add a test sentence with every rule change.
- fit_scan has the quotes and checks shape of fit_evidence, so `readScan` and the exports read both. Never write stages, ai_focus, b2b, geo_scope, fit_evidence or fit_checked_at from this scan: only qualify sets fit_checked_at, and that is how qualify still finds these investors.
- Status: likely, or not_fit when a point rules the investor out; only when early stage and AI are both shown and the scan found something; never fit; written only while fit_status is unchecked.
- In `decideFit` the source is "website text (not AI-checked)" (SCAN_SOURCE): after AI-read website quotes and deals, before lists. If the site now refuses automated reading (robots.txt, terms, a block), the scan is not used and qualify clears fit_scan.
- Not part of `npm run auto`.

## Qualify (`import:early`, `qualify`, `export:fit`)

- Goal: investors who back AI startups at pre-seed or seed, invest in B2B, and are not limited to one state, country or region.
- Code: `scripts/import-early.ts`, `scripts/qualify.ts`, `scripts/export-fit.ts`, `shared/lib/qualify/` (early, pages, answers, decide, qualify-firm, store), `scripts/lib/qualify/export.ts`. Columns from migrations `20261225000100` and `20261226000100` (fit_status likely, directory columns). Tests use made-up data, a fake local server and a fake model only.
- import:early: match by website host, then normalized name. Type: Fund -> vc, Person -> angel, others -> other. Fill nulls only. Never import "Fit for us". "Stage (own website)", "Page checked" and "Note" have no column and are not imported.
- qualify: investors with early_deal_count > 0 or early stage in an investor list or fit_scan, and fit_status 'unchecked' or fit_checked_at null; those with early stage, AI and B2B in fit_scan first, then those with AI and B2B shown, then most early deals; people (angels) and investors without a website are skipped and counted. Same website rules as verify (`site-rules.ts`), at most 3 pages (home, thesis/about/FAQ, apply/pitch), at most 12,000 characters per investor. Qwen with search OFF answers stages, ai_focus, b2b, geo_scope, geo_note, apply_url, check_size, leads_rounds, verticals in one call, each with a quote and page_url; code drops any quote not in the text shown, or that does not support the value (consumer_only, limited and "only later stages" need an "only"-type word); apply_url must be a link on the pages read; check_size and verticals must be words of the quote. The last three only fill empty fields and never change the decision.
- Code decides (`decide.ts`), never the AI. Early stage and AI: a verified quote, early_deal_count > 0 (all our early deals are voice AI startups), or an investor list. B2B and geography: a verified quote or an investor list. The website comes first; a list only counts where the website does not say. From lists (`claims.ts`), early stage: Pre-seed, Seed, Idea/first check; AI: AI, AI/ML, Artificial Intelligence, Machine Learning; B2B: B2B, SaaS, Enterprise Software; geography: only No Warm Intro's Geography column (global or several places = shown, exactly one state, country or region = limited, empty or unclear = not stated). not_fit: a verified quote says consumer only, only Series A or later, or limited to one region, or that Geography column is limited. fit: all four shown (geography global or multi_region). likely: early stage and AI shown, B2B and/or geography not stated (named in the reason). review: everything else. An unreadable site is likely at most, and the reason says so. "Not stated" is never yes. fit_evidence.checks keeps each point's value and source (website, deal, SCAN_SOURCE or directory). Details fill nulls only ("not_stated" counts as empty); check_status is never changed.
- `--recheck` keeps an earlier good reading when a site does not open this time, but not when robots.txt or the terms now refuse. `enable_thinking: false` is sent for qualify, test:ai and the dashboard only (Qwen3.5 and later think by default).

## Weekly run (`npm run auto`, `.github/workflows/weekly.yml`)

- Weekly schedule plus manual run, Node 22, `npm ci`, `npm run auto`, 5 hour timeout, one run at a time, `permissions: contents: read`. Secrets only from GitHub Actions secrets (names in the README). `data/voice-startups.csv` is not in the repo, so scan:voice also reads the `VOICE_STARTUPS_CSV` variable.
- The repo is public: with CI=true scripts print counts only, never firm names or data. Never upload CSVs or other data as artifacts. Keep it that way in every script `auto` runs (`isCi` in `scripts/lib/ci.ts`).

## Zero cost (must spend nothing)
- Search only with `enable_search: true` and `search_options` { search_strategy: "max", forced_search: true, enable_source: true }. Never `search_strategy` "agent" or "agent_max", never the `web_search` tool, never any `tools` list: all are paid. `assertFreeRequest` checks every request; keep `guards.test.ts` passing.
- Collection, verify, qualify and the dashboard's AI refuse to run from 9 January 2027 (UTC+8); free search ends 10 January 2027 (UTC+8). Verify, qualify and the dashboard use the same `ModelRunner` (model fallback, `--max-tokens`, 1 call per second) and the free search options.
- On HTTP 403 `AllocationQuota.FreeTierOnly` move to the next model; when all are used up, stop and leave tasks pending.
- `--max-tokens` per model holds across runs (`model_usage` table for full runs, `data/collect-test-usage.json` for --test).
- Do not add anything that could be billed without asking the owner first.

Scripts and tests run with Node's built-in TypeScript support (Node 22.18 or later), so imports inside
`scripts/`, `shared/` and the tested files in `src/lib/investors` use relative paths with the `.ts` extension, `import type` for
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
- SUPABASE_SECRET_KEY is used only inside `scripts/`: the dashboard always uses the logged-in user's client. AI_API_KEY, AI_BASE_URL and AI_MODELS are used by the scripts and by `src/lib/investors/ai.ts`, which is server-only. Never give them the NEXT_PUBLIC_ prefix. Dashboard code must never import from `scripts/` (ESLint blocks it in `src/` and `shared/`).
- Never print, log or hardcode a key. Never put collected data in the repo (`data/` is git-ignored).

### Data quality
- Never guess a value. Use null when the source does not say it.
- Every funding round needs a source URL (a `round_sources` row linking it to a `raw_articles` row).
- Save an item only if its source URL is among the sources returned by that same search. Count and report rejected items.
- Startups: pre-seed or seed only, announced on a known date inside the lookback. The same startup and stage within 60 days is one round; add the new source to it.
- Keep amounts in their original currency; never convert. Never overwrite a known value; only fill nulls.
- Save everything as unverified. For angels, public professional details only: never a personal email or phone.
- Check a site's terms and robots.txt before collecting from it. If the terms forbid automation, or cannot be found, stop and ask the owner.
- Exception: a VC firm's own public website may be opened by `npm run verify`, within these limits only: robots.txt first; at most 4 pages (home, about, portfolio, contact) plus its terms page if the home page links one; if those terms forbid automated access, use nothing from the site and mark it needs_review; one request at a time, at least 2 seconds apart (longer if robots.txt asks), 20 second timeout; never get around a block or CAPTCHA. Save LinkedIn, contact and portfolio URLs only when linked on the firm's own site; never open LinkedIn; never save personal emails or phone numbers.
- `npm run scan:voice` follows the same website limits as verify, with fewer pages: robots.txt first; the home page and the portfolio page only, plus the terms page if the home page links one; if those terms forbid automated access, use nothing from the site; one request at a time per site, at least 2 seconds apart (longer if robots.txt asks), 20 second timeout; never get around a block or CAPTCHA. Only different sites may be read in parallel (at most 10).
- `npm run qualify` follows the same website limits as verify: robots.txt first; at most 3 pages (home, one thesis/about/FAQ page, one apply/pitch page, only when the home page links them) plus the terms page if linked; if those terms forbid automated access, use nothing from the site and mark it review; one request at a time, at least 2 seconds apart (longer if robots.txt asks), 20 second timeout; never get around a block or CAPTCHA.
- `npm run scan:fit` follows the same limits and reads the same pages as qualify; only different sites may be read in parallel (at most 10).
- Never scrape FinSMEs, Crunchbase or LinkedIn. Respect robots.txt and crawl delays. These bans stay for `npm run verify`, `npm run scan:voice`, `npm run scan:fit` and `npm run qualify` too.

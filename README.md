# Funding Tracker

Tracks AI and Voice AI startups that raised pre-seed or seed rounds in the last 3 months in
Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada and Australia, plus the investors,
accelerators, grants and startup credits around them.

1. A script on your computer asks Qwen (Alibaba Cloud Model Studio) to search the web, using
   Qwen's built-in search (`enable_search`, free until 10 January 2027). We do not crawl any
   website ourselves.
2. The script checks every answer in code and saves the results in a Supabase database.
3. A Next.js dashboard on Vercel shows the owner's own database (seven lists, loaded with
   `npm run import:database`) and our findings about its investors, live and with filters.

The scripts of steps 1 and 2 still work on the **older tables**. The dashboard no longer reads those
(see [Older tables](#older-tables)).

Everything is run by hand. The weekly GitHub Actions job that ran `npm run auto` is paused
(see [Weekly run](#weekly-run-github-actions)).

| Folder | What it holds |
| --- | --- |
| `src/app` | Dashboard pages |
| `src/lib` | Dashboard code, including Supabase clients |
| `scripts` | Collection scripts, run with npm commands on your computer |
| `shared` | Types and constants used by both (countries, stages, categories) |
| `shared/lib` | Code used by both the scripts and the dashboard's server: AI calls and guards, website rules, qualify, investor list claims, CSV |
| `supabase/migrations` | SQL files for the database |

## Setup

You need Node.js 22.18 or later (scripts use Node's built-in TypeScript support), a Supabase
project and an Alibaba Cloud Model Studio API key.

1. Install packages:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and fill it in. In Supabase, the keys are under
   **Project Settings > API Keys** and the project URL is under **Project Settings > Data API**
   (or the **Connect** button).

   | Variable | Where it is used |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Dashboard and scripts |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Dashboard (starts with `sb_publishable_`) |
   | `SUPABASE_SECRET_KEY` | Scripts only (starts with `sb_secret_`). Never share it. |
   | `AI_API_KEY` | Scripts and the dashboard's server, never the browser. Model Studio API key for the region of `AI_BASE_URL`. |
   | `AI_BASE_URL` | Scripts and the dashboard's server. Native DashScope API URL ending in `/api/v1`, e.g. `https://dashscope-intl.aliyuncs.com/api/v1` or `https://<WorkspaceId>.<region>.maas.aliyuncs.com/api/v1`. Not `/compatible-mode/v1`. |
   | `AI_MODELS` | Scripts and the dashboard's server. Comma-separated models that support `enable_search`, in order of use, e.g. `qwen4-max,qwen3.6-plus`. When one model's free quota or token limit is used up, the next is used. Add `@text` or `@multimodal` to a name to choose its endpoint by hand. |

   Keys only work in the region they were made in. Check the model list in the
   [web search docs](https://help.aliyun.com/en/model-studio/web-search). In Model Studio, turn on
   **free tier only** for each model, so a used-up free quota returns an error instead of a bill.

3. Run the migrations (see below).

4. Check everything is connected:

   ```bash
   npm run check
   ```

   It lists any missing variables by name, confirms every table and the newer columns can be
   reached with the secret key, and confirms anonymous visitors are blocked.

5. Check that each AI model works:

   ```bash
   npm run test:ai
   ```

   It makes one tiny call to every model in `AI_MODELS`, with search and thinking off, and prints
   `OK` or `FAILED`, the time, the tokens and the reason of a failure: wrong key, wrong model
   name, free quota finished, wrong region or URL, or network. The key is never printed. Tokens
   are added to `db_ai_usage`. It ends with exit code 1 if any model fails.

6. Start the dashboard:

   ```bash
   npm run dev
   ```

   Open http://localhost:3000 and log in (see [Add a user by hand](#add-a-user-by-hand)).

## Run the migrations

The SQL files in `supabase/migrations` must be run in name order, once each.

1. In Supabase, open **SQL Editor** and click **New query**.
2. Paste the whole of `supabase/migrations/20261223000100_initial_schema.sql` and click **Run**.
3. Open a new query, paste `supabase/migrations/20261223000200_row_level_security.sql` and
   click **Run**.
4. Open a new query, paste `supabase/migrations/20261223000300_investor_details_resources_tasks.sql`
   and click **Run**.
5. Open a new query, paste `supabase/migrations/20261224000100_model_usage.sql` and click **Run**.
6. Open a new query, paste `supabase/migrations/20261224000200_investor_checks.sql` and click **Run**.
7. Open a new query, paste `supabase/migrations/20261224000300_investor_voice_ai.sql` and click **Run**.
8. Open a new query, paste `supabase/migrations/20261225000100_investor_fit.sql` and click **Run**.
9. Open a new query, paste `supabase/migrations/20261226000100_investor_likely_directories.sql`
   and click **Run**.
10. Open a new query, paste `supabase/migrations/20261227000100_investor_search_view.sql` and
    click **Run**.
11. Open a new query, paste `supabase/migrations/20261228000100_investor_fit_scan.sql` and
    click **Run**.
12. Open a new query, paste `supabase/migrations/20261229000100_master_lists.sql` and click **Run**.
13. Open a new query, paste `supabase/migrations/20261229000200_master_search.sql` and click **Run**.
14. Open a new query, paste `supabase/migrations/20261229000300_master_all.sql` and click **Run**.
15. Open a new query, paste `supabase/migrations/20261230000100_investor_facts.sql` and click **Run**. It ends with a
    small table: how many investors were matched and how many were not.
16. Open a new query, paste `supabase/migrations/20261230000200_owner_database.sql` and click **Run**.
17. Open a new query, paste `supabase/migrations/20261230000300_database_views.sql` and click **Run**. It ends with
    the number of records in each tab.
18. Fill the lists: `npm run import:database` when the seven lists are not in the database yet, else
    `npm run refresh:database` (about a minute).
19. Open a new query, paste `supabase/migrations/20261231000100_enrichment.sql` and click **Run**.
20. Open a new query, paste `supabase/migrations/20261231000200_enrichment_contact.sql` and click **Run**. Then run
    `npm run import:enrichment`.
21. Run `npm run check`. Every line should show `OK`. A `WARN` about an older table does not matter to the dashboard.

The last four files are all the dashboard needs. `20261230000200` adds one table for each list of the owner's
file (`db_firms`, `db_angels`, `db_companies`, `db_grants`, `db_accelerators`, `db_loans`, `db_perks`; every column is text,
exactly as in the file) and `db_investor_checks`, our findings. `20261230000300` adds the search table `db_records`, one
view for each tab, the saved menu counts, the functions that fill them, and `db_ai_usage` (tokens used per AI model, with
the totals of `model_usage` copied). `20261231000100` adds `db_enrichment` for the **Enrichment** tab, with its view and menu counts;
it changes none of the other tables. `20261231000200` adds four columns to it (why contact, how to contact, contact link,
Pakistan link); run it again whenever you run `20261231000100` again. All four are safe to run twice. The paragraphs below are about the files before them.

The first file creates the tables. The second turns on row level security: logged-in users can
read and edit every table, and anonymous visitors get nothing. The third adds investor details
(website, stages, focus, source, review status) and the `resources` and `collect_tasks` tables.
The fourth adds `model_usage`, which keeps each AI model's token use across runs. The fifth adds
the website-check columns to `investors` (`invests_in`, LinkedIn, contact and portfolio URLs,
last investment, `check_status`, reason, evidence, date). The sixth adds the Voice AI columns
(`voice_ai`, `voice_startups`, `voice_evidence`, `voice_checked_at`). The seventh adds the
early-stage and fit columns (`early_deal_count`, `geo_scope`, `b2b`, `ai_focus`, `apply_url`,
`fit_status` and others). The eighth allows `fit_status` = `likely` and adds columns for details
from investor directories (`contact_names`, `verticals`, `check_size`, `leads_rounds`,
`cold_investments`, `founder_notes`, `directory_source`, `directory_data`). All use the same access rules.
The ninth adds the view `investor_search`, which the dashboard reads: logged-in users only. The tenth
adds `fit_scanned_at` and `fit_scan` (what `npm run scan:fit` finds) and updates the view to use them.
The eleventh adds the four master tables (`all_investors`, `all_people`, `all_companies`, `all_programs`),
which logged-in users can only read. The twelfth adds their search indexes, one read-only view per table and
the function `master_menus` (menu values with counts); it changes no data. The thirteenth adds
the view `master_all`, which joins the four tables for the **All** tab, its menu function `master_all_menus` and
two small indexes. The dashboard's list tabs need these three and the fourteenth. Each is safe to run twice, with one exception: once
the thirteenth has run, the twelfth stops with an error and changes nothing. To run it again, first run
`drop view if exists public.master_all, public.master_investor_list cascade;`, then the twelfth, thirteenth and fourteenth. The fourteenth adds
`all_investor_facts`: one row per `all_investors` id with the answers of the matching row of `investors` (AI, B2B,
geography, Voice AI, leads rounds, early deals, check status, our requirements), and the function
`refresh_investor_facts` that fills it. The same function saves the menu counts of All and Investors in
`master_saved_menus`, so that the pages open quickly. Run it again whenever you run the twelfth or thirteenth again.
Run the tenth before you use or deploy the code of this step: `qualify`, `stats`, the exports and the dashboard need it.

## Collect data

Collection must cost nothing. It runs only before **9 January 2027 (UTC+8)**: Alibaba's
[notice of 9 December 2026](https://www.alibabacloud.com/en/notice/detail?id=2376) makes search
with `enable_search` free until 10 January 2027 (UTC+8), and the script refuses to run from the
day before.

Always try the test first. It runs 4 tasks, prints the search result URLs, the items it kept and
the reason for each rejected item, and writes nothing to the database:

```bash
npm run collect -- --test
```

Then run the collection:

```bash
npm run collect                          # stops after 50 searches
npm run collect -- --max-searches 120    # a higher search limit
npm run collect -- --max-tokens 500000   # a lower token limit per model (default 900,000)
npm run collect -- --only vc_firms --countries PK,AE,QA,SA   # only these task kinds and countries
```

`--only` takes task kinds: `vc_firms`, `angels`, `accelerators`, `directories`, `grants`,
`startups`, `credits`. `--countries` takes codes: `PK`, `AE`, `QA`, `SA`, `US`, `GB`, `CA`,
`AU`. With `--countries`, the two global tasks are left out.

- Tasks, in order, for Pakistan, UAE, Qatar, Saudi Arabia, then USA, UK, Canada and Australia.
  In each country: VC firms (3 searches: firms based there; firms investing in AI, pre-seed or
  seed there; members of the national VC association or official ecosystem portal), angel
  investors, accelerators and incubators, investor directories, grants and zero-equity funding,
  and last Voice AI startups and other AI-native startups with a pre-seed or seed round, for
  each calendar month inside the lookback. Then two global tasks: zero-equity funding, and
  startup credits (AWS, OpenAI, Deepgram, Clay, Google Cloud, Microsoft and similar). 122 tasks
  in all.
- The lookback starts exactly 3 months before today (24 Dec -> 24 Sep). Startup tasks are split
  by calendar month inside it (e.g. `startups:PK:ai:2026-09` covers 24-30 Sep), so task keys
  stay the same from day to day and a stopped run resumes.
- One task at a time, at most one call per second. A failed task is retried at most twice.
- Progress is kept in the `collect_tasks` table. Running again skips finished tasks and
  retries failed ones.

### Zero-cost guards

- Search uses only `enable_search` with `search_strategy: "max"`, `forced_search` and
  `enable_source`. The paid `agent` / `agent_max` strategies and the `web_search` tool are
  never used: every request is checked before it is sent, and a test fails if any request
  could contain them.
- If a model answers HTTP 403 `AllocationQuota.FreeTierOnly` (free quota used up), the next
  model in `AI_MODELS` is used. When every model is used up, the run stops cleanly and the
  remaining tasks stay pending.
- `--max-tokens` (default 900,000) is a limit per model across all runs. Full runs record use in
  the `db_ai_usage` table; `--test` runs record it in `data/collect-test-usage.json`; the limit
  counts both. The limit is checked before each call, so the last call can go a little over.
- `--max-searches` (default 50) is checked before each task's search the same way.
- `AI_BASE_URL` must end with `/api/v1`; the script explains the fix if it does not.
- The run ends with searches, tokens, per-model use and an estimated cost
  (`scripts/lib/collect/pricing.ts`). Your Alibaba Cloud bill is the real figure.

### What gets saved

- An item is saved only if its `source_url` is one of the sources that the same web search
  returned. Others are rejected and counted.
- Startups: the round must be pre-seed or seed and announced on a known date inside the
  lookback. The location must be stated: the country, or a city whose country is then used.
  An ambiguous city is saved with country null; an item with no location at all is rejected; a
  different country than the task's is rejected.
- Sources: the company's own website, investors' websites and official program pages are
  preferred when the search returns them.
- The amount is kept in its original currency, never converted. An amount without a currency
  is dropped.
- The same startup and stage within 60 days is one round; a new source is added to it.
- Existing rows are never overwritten; only their empty fields are filled.
- Angels: public professional details only. Emails and phone numbers are removed.
- Everything is saved as `unverified`, for review in the dashboard.

## VC firms: import, verify, export

Finding a firm's name is not enough. These commands build a confirmed list of VC firms: each one
is confirmed by an SEC record or checked on the firm's own website.

### 1. Import your own list (optional)

Put candidates in `data/vc-seed.csv` (the `data/` folder is git-ignored), with this first line:

```csv
name,country,source_url,website
Example Ventures,PK,https://example.com/article-about-it,example-ventures.com
```

`country` is a 2-letter code; `source_url` and `website` may be empty, and the `website` column
may be left out. A website on a directory, news or social site (LinkedIn, Crunchbase and the
like) is reported and left out. Then:

```bash
npm run import:vc
```

Firms are saved as `unverified` and `unchecked`. A firm whose name (ignoring case, punctuation
and words like Ltd) is already saved, or repeats earlier in the file, is skipped; if the saved
firm has no website and the file gives one, the website is filled in. A saved value is never
overwritten. The command prints how many were imported, skipped and filled.

### 1b. Import VC firms from the SEC (US and others)

Download the SEC's monthly **Exempt Investment Advisers** CSV file (Form ADV data for exempt
reporting advisers) and save it as `data/sec-exempt-advisers.csv`. Then:

```bash
npm run import:sec -- --dry-run   # reads the file, prints counts, touches nothing
npm run import:sec                # saves to Supabase
```

- A row is kept only if item 2.B(1) is `Y` (adviser solely to venture capital funds), the main
  office country is one of our 8 countries, the latest filing is within 12 months of the newest
  filing in the file, and the firm has a website of its own.
- Website cells can hold several values or an email: the first real host is used, never an
  email, @handle, profile page, or social or directory site. Only the site root is kept.
- Repeats (same website host or same name) keep the newest filing.
- Firms are saved as type `vc`, status `unverified`, check status `confirmed` with the reason
  "SEC Form ADV item 2.B(1): adviser solely to venture capital funds; website not opened", and
  the firm's SEC page (`https://adviserinfo.sec.gov/firm/summary/<CRD>`) as source and evidence.
- A firm already saved (same name, or same website) only gets its empty fields filled; it is
  marked confirmed only if it was not confirmed already. Running it twice changes nothing.
- Phone numbers, street addresses and people's names in the file are never read or saved.
- The SEC file says what a firm told the SEC, not that it invests in AI startups. `npm run verify`
  skips these firms, because they are already confirmed.

### 2. Verify on the firm's own website

```bash
npm run verify -- --countries PK,AE,QA,SA
npm run verify -- --countries PK --limit 5 --max-searches 5   # a small first run
```

For each unchecked VC firm (based in, or investing in, the given countries):

- If the website is missing, one free search (strategy `max`) looks for it. Directories, news
  sites, social sites, Crunchbase and LinkedIn are never accepted, and the site must be among
  that search's results. With `--max-searches` used up, such firms stay unchecked.
- robots.txt is read first. Then at most 4 pages of the firm's own site: home, about,
  portfolio and contact (only those the site links). If the home page links a terms page, it is
  read before the others; if it forbids automated access, nothing from the site is used.
- One request at a time, at least 2 seconds apart (longer if robots.txt asks), 20 second
  timeout, at most 2 MB a page. A block or CAPTCHA page is never worked around.
- Qwen reads the page text with search **off** and answers in JSON, with a short exact quote
  and the page URL for each answer. The script checks that each quote really is in that page's
  text, and drops the answer if not.
- **confirmed** only if all four pass: the site opens, the name is on the site, a quote shows
  it invests in startups, and a quote or address shows the country. Otherwise **needs_review**
  with the reason, for example `site did not open (HTTP 404)`, `blocked by robots.txt`,
  `terms forbid automated access` or `country not stated`.
- LinkedIn, contact and portfolio URLs are saved only when linked on the firm's own site.
  LinkedIn is never opened. Emails and phone numbers are never saved.
- Known values are never overwritten. Every firm stays `unverified` for your review.
- Stop any time with Ctrl+C; the next run continues with the firms still unchecked. The same
  zero-cost guards as `collect` apply (free search only, model fallback, `--max-tokens`).

### 3. Export

```bash
npm run export:vc -- --countries PK,AE,QA,SA
```

Writes `data/vc-firms.csv`: name, country, invests in, stages, focus, website, LinkedIn, contact
page, last investment, check status, confirmed by (`SEC record` or `Firm website`), reason,
evidence URL, checked date. Confirmed firms come first, then needs_review, then unchecked.

## Voice AI investors: import, scan, export

These commands mark which VC firms invest in Voice AI. No AI is called in any of them.
`voice_ai` is `yes`, `not_found` or `not_checked` (the default).

### 1. Import known Voice AI deals

Put deals in `data/voice-deals.csv` (UTF-8; a BOM at the start is fine), with this first line:

```csv
investor,investor_country,investor_website,startup,stage,date,source_url
Example Ventures,US,https://example.vc,Example Voice,Seed,2026-03,https://example.com/article
```

```bash
npm run import:voice -- --dry-run   # reads the file, prints counts, touches nothing
npm run import:voice                # saves to Supabase
```

- The source URLs are never opened. A row without an investor, a startup or a web address in
  `source_url` is left out. `date` is `YYYY-MM` or `YYYY-MM-DD`; anything else is saved as null.
- An investor is matched to a saved one by website host first, then by name (ignoring case,
  punctuation and words like LLC). A new one is saved as type `vc` (`other` for Y Combinator,
  Alchemist, Forum Ventures and Antler), `unchecked` and `unverified`. An empty country is
  saved as null. A website on a directory or social site is reported and left out.
- The investor gets `voice_ai` = `yes`, the startup in `voice_startups`, and the deal (startup,
  stage, date, source URL) in `voice_evidence`. Only empty fields are filled. Running it twice
  adds nothing.

### 2. Scan the firms' own websites

```bash
npm run scan:voice -- --countries PK,AE,QA,SA --limit 20   # a small first run
npm run scan:voice -- --concurrency 4                      # sites read in parallel (default 8, max 10)
```

For each VC firm with a website that has not been scanned yet:

- The same website rules as `npm run verify`, with fewer pages: robots.txt first, then the home
  page, the terms page if the home page links one (if it forbids automated access, nothing from
  the site is used), and the portfolio page if linked. Nothing else.
- One request at a time per site, at least 2 seconds apart (longer if robots.txt asks), 20 second
  timeout. Only different sites are read at the same time. A block or CAPTCHA is never worked
  around.
- It looks, in code only, for startups listed in `data/voice-startups.csv` (`name,domain,match`)
  and for phrases such as "voice AI", "voice agents", "speech recognition" and "text-to-speech"
  (whole words: "invoice AI" does not count). `match=name`: the whole name, case-sensitive, or a
  link to its domain. `match=link`: only a link to its domain (use this for common words like
  Color or Arc); such rows without a domain are skipped.
- A match sets `voice_ai` = `yes` with the page URL and a short snippet. No match sets
  `not_found`, but a firm already `yes` stays `yes`. If the site cannot be read, `voice_ai` is
  left as it was and the reason is saved. `check_status` is never changed.
- Each firm is saved as soon as it is done; stop with Ctrl+C and run again to continue. To scan a
  firm again, clear its `voice_checked_at` in Supabase.

### 3. Export

```bash
npm run export:voice
```

Writes `data/voice-vc-firms.csv` with the VC firms whose `voice_ai` is `yes`: name, country,
website, number of voice startups, voice startups, proof type (`deal`, `firm website` or
`both`), proof links, check status. Ordered PK, AE, QA, SA, US, GB, CA, AU, then other
countries; within each, most voice startups first.

## Investor lists: import all, stats, export

Save the lists in `data/` (git-ignored), then:

```bash
npm run import:all -- --dry-run   # reads the files, prints counts, touches nothing
npm run import:all                # saves to Supabase
npm run stats                     # what is saved now (read only)
npm run export:all                # writes data/investors-all.csv
```

`import:all` imports these files and skips the ones that are not there:

| File | Source name |
| --- | --- |
| `data/directory-investors.csv` | Seed fund lists |
| `data/active-preseed.csv` | Active Pre-Seed |
| `data/no-warm-intro.csv` | No Warm Intro |
| `data/saas-angels.csv` | SaaS Angels |

One file, or a file with another format (for example Ramp):

```bash
npm run import:directory -- --file data/ramp.csv --source "Ramp" --dry-run   # unknown format: prints its headers
npm run import:directory -- --file data/ramp.csv --source "Ramp" --map "name=Investor,website=URL,stage=Stage" --dry-run
npm run import:directory -- --file data/ramp.csv --source "Ramp" --map "name=Investor,website=URL,stage=Stage"
```

`--map` fields: name, first_name, last_name, type, website, stage, verticals, check_size, country,
linkedin, contact, leads, notes. Use the same `--source` name each time you import the same list.

- Every real investor is saved, also when AI, B2B, stage or geography is missing. Every row that is
  not saved is counted with a reason.
- Emails and phone numbers are removed before anything is saved.
- A firm is matched to a saved one by website, then by name. A person is matched by LinkedIn
  profile, then by name. Two different people with the same name are not merged: the second is
  skipped and counted, because names are unique in the database.
- Only empty fields are filled. The list's name is added to `directory_source` and the original row
  is kept in `directory_data`. Running it twice changes nothing.
- SaaS Angels are people: their company and its website are kept in `directory_data` only.
- These are claims from lists: nothing is marked as confirmed.

`export:all` writes every investor (fit first, not_fit last) with source and check_status. In the
columns stages, AI, B2B and geography, "(list)" means a list says it, "(website)" means the
investor's own website says it, and "(website text)" means `scan:fit` found it there without AI.

## Early-stage investors: import, qualify, export

Goal: investors who back AI startups at **pre-seed or seed**, invest in **B2B**, and are **not
limited to one state, country or region**.

### 1. Import the early-stage investors file

Save it as `data/early-stage-investors.csv`. Columns are found by their header names
(`Investor`, `Type`, `Country`, `Early-stage voice AI startups backed`, `Latest deal`,
`Startups`, `Website`, `Sector (own website)`, `Geography (own website)`, `Apply link`).

```bash
npm run import:early -- --dry-run   # reads the file, prints counts, touches nothing
npm run import:early                # saves to Supabase
```

- Matched to a saved investor by website host first, then by name. Fund -> `vc`, Person ->
  `angel`, everything else -> `other`. Only empty fields are filled; running it twice changes
  nothing.
- "Fit for us" is never imported: `qualify` decides that. "Stage (own website)", "Page
  checked" and "Note" have no column and are not imported either.

### 2. Scan websites without AI

```bash
npm run scan:fit -- --limit 20        # a small first run
npm run scan:fit                      # everyone not scanned yet
npm run scan:fit -- --concurrency 4   # sites read in parallel (default 8, max 10)
```

- Finds early stage, AI, B2B and geography in the website text with phrase rules, in code only: **no AI
  call and no tokens**. It also works after 9 January 2027.
- Reads every investor except angels that has a website, is `unchecked` and was not scanned before.
  Order: early stage or AI in an investor list, then family offices whose notes say "Says it backs
  startups", then VC firms, then the rest.
- The same website rules and the same pages as `qualify` below. One request at a time per site, 2 s apart.
- The exact sentence and its page are saved in `fit_scan`. Questions, negations, news, biographies, office
  addresses and unclear sentences give nothing: a missed point is only "not stated".
- If early stage and AI are both shown, `fit_status` becomes `likely` (or `not_fit` when a sentence or a list
  rules the investor out). From this scan alone it is never `fit`. Otherwise it stays `unchecked`.
- `qualify` still reads these investors later and may replace the result. The scan never replaces a
  `qualify` result. Do not run the two at the same time.
- Saves after each investor; stop any time and run again to continue. An investor that gives an error is
  counted and tried again next run. A website that could not be read is saved with the reason and not tried again.

### 3. Qualify on the investor's own website

```bash
npm run qualify -- --limit 10                 # a small first run
npm run qualify -- --countries US,GB --max-tokens 500000
npm run qualify -- --redecide                 # apply the rules again to saved evidence: no web, no AI
npm run qualify -- --recheck --limit 20       # read again investors already checked
```

- Takes investors that `qualify` has not checked yet and that have an early deal, or that an investor list
  or `scan:fit` calls early stage. Those where `scan:fit` found early stage, AI and B2B come first, then
  those with AI and B2B shown, then most early deals.
  People (angels) and investors without a website are skipped and counted.
- The same website rules as `verify`: robots.txt first, the terms page if linked (a ban on
  automated access means nothing is used), then at most 3 pages: home, one thesis / about / FAQ
  page and one apply / pitch page. At most 12,000 characters of text per investor.
- Qwen reads the text with search **off** and answers, in one call, stages, AI focus, B2B,
  geography, the apply link, check size, whether it leads rounds, and verticals, each with an exact quote.
  Check size, leading and verticals only fill empty fields; they never change the decision. Code checks every quote against the page and drops what
  fails. Text on the page is treated as data, never as instructions.
- **Code decides, not the AI:**
  - **not_fit**: a quote says consumer only, only Series A or later, or limited to one region; or the
    No Warm Intro list names exactly one state, country or region.
  - **fit**: early stage, AI, B2B and geography (global or several regions) all shown.
  - **likely**: early stage and AI shown and nothing rules it out, but B2B and/or geography is
    not stated. The reason names what is not stated.
  - **review**: everything else, with the missing points in the reason.
- Early stage and AI are shown by a website quote, an early deal (every early deal in the file is
  a voice AI startup) or an investor list. B2B and geography are shown by a website quote or a
  list. The website comes first: a list only counts where the website does not say. What `scan:fit` found
  counts after website quotes read by AI and after deals, and before lists. From lists,
  geography is read only from No Warm Intro's Geography column, never from a head office. "Not
  stated" never counts as yes. Each point keeps where it came from: `website`, `deal`,
  `website text (not AI-checked)` or `directory`.
- If the website could not be read, the result is `likely` at most, and the reason says so.
- `--redecide` uses the saved evidence only: no website is opened, no AI is called.
- `--recheck` starts with the oldest check, so a stopped recheck goes on where it stopped. If a
  site does not open this time, an earlier good reading is kept.
- Model thinking is turned off for `qualify` (`enable_thinking: false`): Qwen3.5 and later think
  by default, and thinking counts as output tokens. The run prints the average tokens per call.
- Saves after each investor; stop any time and run again to continue. The same zero-cost
  guards as `collect` apply (model fallback, `--max-tokens`, refuses to run from 9 January 2027).

### 4. Export

```bash
npm run export:fit
```

Writes `data/fit-investors.csv`: fit first, then likely, then review (never not_fit), most early
deals first.
Columns: name, type, country, website, apply link, stages, AI, B2B, geography, geography note,
early deals, startups, last deal, status, reason, points from (website, deal, website text or directory), proof links.
AI, B2B and geography are the values the decision used.

### Wrong websites

```bash
npm run fix:websites -- --dry-run   # lists them, changes nothing
npm run fix:websites                # sets them to null and resets voice_checked_at
```

Clears saved websites that are not a firm's own site: directories, news and social sites, and
podcasts.apple.com, open.spotify.com, snapchat.com, carta.com, view.ceros.com, arkpes.com,
netagesolutions.com and fiscloudservices.com. ycombinator.com is accepted only as the website of
Y Combinator itself.

## Weekly run (GitHub Actions)

`npm run auto` runs `qualify`, `scan:voice`, `export:vc`, `export:voice` and `export:fit`, in
that order, and stops with a clear message if one fails. You can run it on your computer too.

**Paused since 30 December 2026**: these steps read and write the older tables, which the dashboard no
longer shows. To start the schedule again, remove the `#` before the two `schedule` lines in
`.github/workflows/weekly.yml`: it then runs every Monday at 03:00 UTC.

It can still be started by hand from the **Actions** tab (**Weekly run > Run workflow**). One run at a time, 5 hour limit, read-only
access to the repository.

Add these in **Settings > Secrets and variables > Actions > New repository secret**:

| Secret | What it is |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Your Supabase project URL |
| `SUPABASE_SECRET_KEY` | The Supabase secret key |
| `AI_API_KEY` | The Alibaba Cloud Model Studio key |
| `AI_BASE_URL` | The DashScope URL ending in `/api/v1` |
| `AI_MODELS` | The model list, as in `.env.local` |
| `VOICE_STARTUPS_CSV` | The whole text of `data/voice-startups.csv` (`data/` is not in the repo) |

The repository is public, so its Actions logs are public: with `CI=true` every step prints
counts only, never investor names or data. The CSV files are thrown away with the runner and
are never uploaded as artifacts. Run `npm run export:fit` (or the other exports) on your
computer to get the files. From 9 January 2027 `qualify` refuses to run, so the weekly run stops
at its first step.

## Dashboard

One page behind a login: the **Overview** and ten lists in the sidebar on the left. Up to 860 pixels wide (a phone) the
sidebar opens from the menu button. The list, filters, sorting and page number are in the URL, so a view can be bookmarked.
The number next to each list is counted live. The look follows `data/design/dashboard-design.html`, light or dark as the device is set.

The **Overview** opens first (`/`): how many First Priority investors have a valid email, their email status, the six with the
highest score, and the size of each list. Click a status or a list to open it.

| List | Table | Filters |
| --- | --- | --- |
| **All records** | all seven lists as one | record type, and those of Investment Firms |
| **Enrichment** | `db_enrichment`: contact checks of the First and Second Priority investors | priority, email status, type, country, source, has LinkedIn |
| **Fit List** | investors with fit status Fit or Likely | those of Investment Firms |
| **Investment Firms** | `db_firms` | our requirements, fund type, country, fund stage, AI, B2B, geography, fit status, Voice AI, leads rounds, has early deals, check status, industry text, has website, has email, has LinkedIn |
| **Angel Investors** | `db_angels` | those of Investment Firms |
| **Companies & Startups** | `db_companies` | country, industry, funding stage, last funding date from/to, investor name, has website, has email |
| **Startup Grants** | `db_grants` | grant type, eligible country, startup stage, industry, equity taken, has deadline |
| **Incubators & Accelerators** | `db_accelerators` | type, country, industry, startup stage, fit status, has website |
| **Loans & Credit Lines** | `db_loans` | loan type, eligible country, industry, has website |
| **Perks & Credits** | `db_perks` | perk type, product category, eligible country, referral needed, has website |

### Loading the data

- `npm run import:database` loads the eight files in `data/database/` and then refreshes the dashboard's copy. Rows are
  replaced by their row number; safe to run twice.
- The dashboard searches and filters a copy (`db_records`) and shows saved menu counts. After changing a `db_` table by hand in
  Supabase, or when an import stopped halfway, run `npm run refresh:database`. `npm run check` says when it is needed.

### Enrichment

`npm run import:enrichment` loads `data/enrichment/investors.csv` (the First and Second Priority investors) and
`data/enrichment/first-results.csv` (the finished contact checks), and prints the totals for each priority and status.

- Status: **Valid** (checked and works), **Unsure** (the check could not confirm it), **Invalid**, **Not found**, or **Not checked yet**.
  A saved email without a check is shown as Not checked yet, with its owner's name from `partner_email_names`. It is never Valid.
- An investor with several saved emails shows one, that of a partner in the list when there is one. The others are in the note (side panel and CSV).
- Safe to run again. A newer result ("checked on") replaces an older one; "Not checked yet" never replaces a result. An investor that
  is no longer in the file stays in the database, and is counted.
- Why contact, how to contact, contact link and Pakistan link come from `investors.csv` as they are. They are in the side panel and the CSV.
- Order: First before Second, then Valid, Unsure, Invalid, Not found, Not checked yet, then rank. The status bar and its numbers count
  the whole list; click one to filter, and again to undo. Invalid appears there only when there is one.
- The side panel has **Copy email**, **Website** and **LinkedIn** buttons.
- These investors are also in the other lists, so they are not added to the number of All records.

### How the filters read the file

- Values separated by commas count one by one: "VC Firm, Private Equity" is under both. A comma inside brackets does not
  split. "(conflicting)" and "(not stated which)" are left out, "US" is under United States, and "Pre-seed" and "Pre-Seed" are one
  value. Tables, side panel and CSV always show the text of the file.
- An empty value is "Not stated", never "No". AI, B2B, geography, Voice AI, leads rounds, early deals, check status, fit
  status and our requirements come from `db_investor_checks`; an investor without a row there is "Not stated".
- **Leads rounds** is "Other answer" when the source says something else than yes or no.
- On All records, **Fund type** and **Stage** are about investors and accelerators, and **Country** is where a record is based (the
  provider's country for grants and loans; perks have none). For who may apply, use **Eligible country** on the list's own tab.
- **Has email** looks for an address in all contact columns, partners and team included. **Has deadline** means a date or
  time is stated, not only "Rolling" or "Varies".
- In the search box and text filters (at most 60 characters) every word must be found. A word of up to 3 letters must
  stand alone, so "AI" does not find "retail"; a longer word may be part of another.

### Table, side panel and export

- **Search** and **Ask AI** share one box: choose with the switch, then press Enter.
- The six most used filters of a list are always shown; **More filters** has the rest, with the number of active ones. Every active
  filter and a changed order are shown as chips: click one to remove it.
- "Filters are not ready yet" in a filter means its values were never counted: run `npm run refresh:database`.
- The table scrolls inside the page; its header and first column stay in place. Click a column name to sort.
- Order: Fit, Likely, Review, none, Not fit; then records with an email; then the name. Companies: newest funding first.
  Columns such as check size are free text, so they cannot be sorted.
- Long cells are shortened in the table. Click a row for every filled column in full, then our findings.
- Every web address in a cell can be clicked, also when there are several. Only http and https links and email addresses.
- **Export CSV** streams every row that matches, 1,000 at a time, with every column in full. If a part cannot be read, the
  download fails instead of ending early. A cell that starts like a formula gets an apostrophe.
- **Ask AI** turns a question (at most 300 characters) into the filters of the open list. Only the question and that list's
  filters and menu values are sent. Code checks every value and says what could not be used. It uses the free quota in
  `AI_MODELS`, records tokens in `db_ai_usage`, stops at 900,000 tokens per model, and is turned off from 9 January 2027
  (UTC+8). The rest of the page keeps working.

## Older tables

No part of the dashboard reads the older tables (`investors`, `startups`, `funding_rounds`, `round_investors`, `round_sources`,
`resources`, `raw_articles`, `collect_tasks`, `crawl_progress`, `model_usage`, `all_investors`, `all_people`, `all_companies`,
`all_programs`, `all_investor_facts`, `master_saved_menus`, `voice_ai_companies`). These still need them, and stop working when
they are deleted. **What they find does not reach the dashboard.**

| What | Needs |
| --- | --- |
| `npm run collect` (not `-- --test`) | `collect_tasks`, `raw_articles`, `startups`, `funding_rounds`, `round_investors`, `round_sources`, `investors`, `resources` |
| `import:vc`, `import:sec`, `import:voice`, `import:early`, `import:directory`, `import:all` | `investors` |
| `verify`, `scan:voice`, `scan:fit`, `qualify`, `fix:websites` | `investors` |
| `stats`, `export:vc`, `export:voice`, `export:all`, `export:fit` | `investors` |
| `auto` and the weekly workflow (paused) | `investors` |
| `import:master`, `refresh:facts` | the `all_` tables, `investors`, `master_saved_menus` |
| `backup:old` | reads all of them |
| **Enrich with AI** and the AI-checked tab (hidden; code in `src/lib/investors` and `src/components/investor-*.tsx`) | `investors` |

`npm run backup:old` saves every row of the older tables to `data/backup/`. Run it, and see "Backup complete: OK", before you
delete any of them.

## Turn off public sign-ups

Only people you add by hand should be able to log in.

1. In Supabase, open **Authentication > Sign In / Providers**.
2. Turn off **Allow new users to sign up**, leave **Allow anonymous sign-ins** off, and save.

Do this before you deploy: every logged-in user can read all data, and edit the older tables.

## Add a user by hand

1. In Supabase, open **Authentication > Users**.
2. Click **Add user > Create new user**.
3. Enter the email and a strong password, tick **Auto Confirm User**, and click **Create user**.

That user can now log in at `/login`. There is no sign-up page.

## Deploy to Vercel

1. In Vercel, click **Add New > Project** and import the repo. Keep the Next.js defaults.
2. Under **Environment Variables**, add these, with the same values as in `.env.local`:

   | Variable | Needed for |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | The dashboard |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The dashboard |
   | `AI_API_KEY` | Ask AI (mark it **Sensitive**) |
   | `AI_BASE_URL` | Ask AI |
   | `AI_MODELS` | Ask AI |

3. Click **Deploy**, open the address and log in.

Do **not** add `SUPABASE_SECRET_KEY` to Vercel: the dashboard never uses it. Never give an `AI_`
variable the `NEXT_PUBLIC_` prefix: it would be sent to browsers. Without the `AI_` variables the
dashboard works, and Ask AI says that AI is not set up. After changing a variable, redeploy.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the dashboard locally |
| `npm run build` | Builds the dashboard |
| `npm run import:master` | Loads the four master lists from `data/` into Supabase; replaces the rows of an earlier import, then runs `refresh:facts` |
| `npm run refresh:facts` | Matches the `investors` table to the big investor list again, for the older master lists |
| `npm run import:database` | Loads the owner's seven lists and our findings from `data/database/`, then refreshes the dashboard |
| `npm run refresh:database` | Fills the dashboard's search table and menu counts again from the `db_` tables |
| `npm run import:enrichment` | Loads `data/enrichment/investors.csv` and `first-results.csv` for the **Enrichment** list |
| `npm run backup:old` | Saves every row of the older tables to `data/backup/`. Reads only. |
| `npm run lint` | Runs ESLint |
| `npm run typecheck` | Runs the TypeScript compiler |
| `npm test` | Runs the unit tests in `scripts/`, `shared/` and `src/` with Node's built-in test runner |
| `npm run check` | Checks `.env.local` and the database |
| `npm run test:ai` | One tiny call to every model in `AI_MODELS`: OK or FAILED with the reason |
| `npm run collect -- --test` | Runs 4 sample tasks and prints the results. Writes nothing to the database. |
| `npm run collect` | Runs the collection and saves to Supabase (`--max-searches N`, default 50; `--max-tokens N` per model, default 900,000; `--only` kinds; `--countries` codes). Refuses to run from 9 January 2027 (UTC+8). |
| `npm run import:vc` | Imports `data/vc-seed.csv` as unchecked VC firms, skipping duplicates |
| `npm run import:sec` | Imports VC-only advisers from `data/sec-exempt-advisers.csv` as confirmed by the SEC record (`--dry-run` touches nothing) |
| `npm run verify` | Checks unchecked VC firms on their own websites (`--countries`, `--max-searches N`, `--max-tokens N`, `--limit N`) |
| `npm run export:vc` | Writes `data/vc-firms.csv` (`--countries`), confirmed firms first |
| `npm run import:voice` | Imports Voice AI deals from `data/voice-deals.csv` (`--dry-run` touches nothing) |
| `npm run scan:voice` | Looks for Voice AI on VC firms' own websites, in code only (`--countries`, `--limit N`, `--concurrency N`) |
| `npm run export:voice` | Writes `data/voice-vc-firms.csv`: VC firms with `voice_ai` = `yes` |
| `npm run import:directory` | Imports one investor list (`--file`, `--source`, `--map`; `--dry-run` touches nothing) |
| `npm run import:all` | Imports every known investor list in `data/` (`--dry-run` touches nothing) |
| `npm run stats` | Prints investor counts. Reads only. |
| `npm run export:all` | Writes `data/investors-all.csv`: every investor, with source and check_status |
| `npm run import:early` | Imports `data/early-stage-investors.csv` (`--dry-run` touches nothing) |
| `npm run scan:fit` | Finds early stage, AI, B2B and geography on investors' own websites, in code only (`--limit N`, `--concurrency N`) |
| `npm run qualify` | Decides fit / likely / review / not_fit on investors' own websites (`--limit N`, `--max-tokens N`, `--countries`, `--redecide`, `--recheck`) |
| `npm run export:fit` | Writes `data/fit-investors.csv`: fit first, then likely, then review |
| `npm run fix:websites` | Clears saved websites that are not a firm's own site (`--dry-run`) |
| `npm run auto` | Runs qualify, scan:voice and the exports in order; used by the weekly GitHub Actions run |

## Rules for collected data

- `.env*` files (except `.env.example`) and the `data/` folder are git-ignored. Never commit
  keys or collected data.
- A value the source does not state is stored as null, never guessed.
- Every funding round links to at least one source URL.
- `npm run collect` does not crawl websites. Only `npm run verify`, `scan:voice`, `scan:fit` and
  `qualify` open web pages, and only an investor's own public site, within the limits above. FinSMEs, Crunchbase and LinkedIn are
  never scraped.

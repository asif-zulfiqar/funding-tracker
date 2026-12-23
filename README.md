# Funding Tracker

Tracks AI and Voice AI startups that raised pre-seed or seed rounds in the last 3 months in
Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada and Australia, plus the investors,
accelerators, grants and startup credits around them.

1. A script on your computer asks Qwen (Alibaba Cloud Model Studio) to search the web, using
   Qwen's built-in search (`enable_search`, free until 10 January 2027). We do not crawl any
   website ourselves.
2. The script checks every answer in code and saves the results in a Supabase database.
3. A Next.js dashboard on Vercel reads that database live, with filters.

Collection is run by hand. There is no scheduled job.

| Folder | What it holds |
| --- | --- |
| `src/app` | Dashboard pages |
| `src/lib` | Dashboard code, including Supabase clients |
| `scripts` | Collection scripts, run with npm commands on your computer |
| `shared` | Types and constants used by both (countries, stages, categories) |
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
   | `AI_API_KEY` | Scripts only. Model Studio API key for the region of `AI_BASE_URL`. |
   | `AI_BASE_URL` | Scripts only. Native DashScope API URL ending in `/api/v1`, e.g. `https://dashscope-intl.aliyuncs.com/api/v1` or `https://<WorkspaceId>.<region>.maas.aliyuncs.com/api/v1`. Not `/compatible-mode/v1`. |
   | `AI_MODELS` | Scripts only. Comma-separated models that support `enable_search`, in order of use, e.g. `qwen4-max,qwen3.6-plus`. When one model's free quota or token limit is used up, the next is used. Add `@text` or `@multimodal` to a name to choose its endpoint by hand. |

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

5. Start the dashboard:

   ```bash
   npm run dev
   ```

   Open http://localhost:3000.

## Run the migrations

The SQL files in `supabase/migrations` must be run in name order, once each.

1. In Supabase, open **SQL Editor** and click **New query**.
2. Paste the whole of `supabase/migrations/20261223000100_initial_schema.sql` and click **Run**.
3. Open a new query, paste `supabase/migrations/20261223000200_row_level_security.sql` and
   click **Run**.
4. Open a new query, paste `supabase/migrations/20261223000300_investor_details_resources_tasks.sql`
   and click **Run**.
5. Open a new query, paste `supabase/migrations/20261224000100_model_usage.sql` and click **Run**.
6. Run `npm run check`. Every line should show `OK`.

The first file creates the tables. The second turns on row level security: logged-in users can
read and edit every table, and anonymous visitors get nothing. The third adds investor details
(website, stages, focus, source, review status) and the `resources` and `collect_tasks` tables.
The fourth adds `model_usage`, which keeps each AI model's token use across runs. All use the
same access rules.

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
```

- Tasks, in order, for Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada and Australia: Voice
  AI startups and other AI-native startups with a pre-seed or seed round, for each calendar
  month inside the lookback; then VC firms, angel investors, investor directories, accelerators
  and incubators, and grants and zero-equity funding. Then two global tasks: zero-equity
  funding, and startup credits (AWS, OpenAI, Deepgram, Clay, Google Cloud, Microsoft and
  similar). 106 tasks in all.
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
  the `model_usage` table; `--test` runs record it in `data/collect-test-usage.json`; the limit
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

## Turn off public sign-ups

Only people you add by hand should be able to log in.

1. In Supabase, open **Authentication > Sign In / Providers**.
2. Turn off **Allow new users to sign up** and save.

## Add a user by hand

1. In Supabase, open **Authentication > Users**.
2. Click **Add user > Create new user**.
3. Enter the email and a strong password, tick **Auto Confirm User**, and click **Create user**.

That user can log in to the dashboard once the login page exists.

## Deploy to Vercel

Import the repo in Vercel and add only these environment variables:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Do **not** add `SUPABASE_SECRET_KEY` or any `AI_` variable to Vercel. They are used only by the
scripts on your computer.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the dashboard locally |
| `npm run build` | Builds the dashboard |
| `npm run lint` | Runs ESLint |
| `npm run typecheck` | Runs the TypeScript compiler |
| `npm test` | Runs the unit tests in `scripts/` with Node's built-in test runner |
| `npm run check` | Checks `.env.local` and the database |
| `npm run collect -- --test` | Runs 4 sample tasks and prints the results. Writes nothing to the database. |
| `npm run collect` | Runs the collection and saves to Supabase (`--max-searches N`, default 50; `--max-tokens N` per model, default 900,000). Refuses to run from 9 January 2027 (UTC+8). |

## Rules for collected data

- `.env*` files (except `.env.example`) and the `data/` folder are git-ignored. Never commit
  keys or collected data.
- A value the source does not state is stored as null, never guessed.
- Every funding round links to at least one source URL.
- We do not crawl websites. FinSMEs, Crunchbase and LinkedIn are never scraped.

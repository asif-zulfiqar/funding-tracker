# Funding Tracker

Tracks AI and Voice AI startups that raised pre-seed or seed rounds in the last 3 months in
Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada and Australia, plus the investors,
accelerators, grants and startup credits around them.

1. A script on your computer asks Qwen (Alibaba Cloud Model Studio) to search the web, using
   Qwen's built-in web search. We do not crawl any website ourselves.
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
   | `AI_BASE_URL` | Scripts only. Model Studio OpenAI-compatible URL, e.g. `https://<WorkspaceId>.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1` |
   | `AI_MODELS` | Scripts only. Comma-separated model names that support web search with the Responses API, e.g. `qwen4-max`. The first is used; retries use the next. |

   Keys only work in the region they were made in. Check the model list in the
   [web search docs](https://www.alibabacloud.com/help/en/model-studio/web-search).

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
5. Run `npm run check`. Every line should show `OK`.

The first file creates the tables. The second turns on row level security: logged-in users can
read and edit every table, and anonymous visitors get nothing. The third adds investor details
(website, stages, focus, source, review status) and the `resources` and `collect_tasks` tables,
with the same access rules.

## Collect data

Always try the test first. It runs 4 tasks, prints what it found and writes nothing:

```bash
npm run collect -- --test
```

Then run the collection:

```bash
npm run collect                       # stops after 50 web searches
npm run collect -- --max-searches 120 # a higher limit
```

- Tasks, in order, for Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada and Australia: for
  each of the last 3 calendar months (counting the current one), Voice AI startups and other
  AI-native startups with a pre-seed or seed round; then VC firms, angel investors, investor
  directories, accelerators and incubators, and grants and zero-equity funding. Then two global
  tasks: zero-equity funding, and startup credits (AWS, OpenAI, Deepgram, Clay, Google Cloud,
  Microsoft and similar). 90 tasks in all.
- One task at a time. A failed task is retried at most twice.
- Progress is kept in the `collect_tasks` table. Running again skips finished tasks and
  retries failed ones, so a stopped run resumes.
- The search limit is checked before each call. One call can run several searches, so a run
  can go a few searches over the limit.
- At the end it prints searches, tokens, rejected items and an estimated cost. Set your model's
  token prices in `scripts/lib/collect/pricing.ts`; the search price there is $10 per 1,000
  (Model Studio's International scope price, Dec 2026). Your Alibaba Cloud bill is the real figure.

### What gets saved

- An item is saved only if its `source_url` is one of the sources that the same web search
  returned. Others are rejected and counted.
- Startups: the round must be pre-seed or seed, announced on a known date inside the lookback,
  and the source must state the startup's country (it must match the task's country).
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
| `npm run collect -- --test` | Runs 4 sample tasks and prints the results. Writes nothing. |
| `npm run collect` | Runs the collection and saves to Supabase (`--max-searches N`, default 50) |

## Rules for collected data

- `.env*` files (except `.env.example`) and the `data/` folder are git-ignored. Never commit
  keys or collected data.
- A value the source does not state is stored as null, never guessed.
- Every funding round links to at least one source URL.
- We do not crawl websites. FinSMEs, Crunchbase and LinkedIn are never scraped.

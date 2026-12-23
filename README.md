# Funding Tracker

Tracks AI and Voice AI startups that raised pre-seed or seed rounds in the last 6 months in
Pakistan, UAE, Saudi Arabia, Qatar, USA, UK, Canada and Australia.

1. A script on your computer collects funding news from websites.
2. An AI model filters the articles and extracts the details.
3. The script saves the results in a Supabase database.
4. A Next.js dashboard on Vercel reads that database live, with filters.

Collection is run by hand. There is no scheduled job.

| Folder | What it holds |
| --- | --- |
| `src/app` | Dashboard pages |
| `src/lib` | Dashboard code, including Supabase clients |
| `scripts` | Collection scripts, run with npm commands on your computer |
| `shared` | Types and constants used by both (countries, stages, categories) |
| `supabase/migrations` | SQL files for the database |

## Setup

You need Node.js 22.18 or later (scripts use Node's built-in TypeScript support) and a
Supabase project.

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
   | `AI_API_KEY`, `AI_BASE_URL`, `AI_MODELS` | Scripts only. Not needed yet. |

3. Run the migrations (see below).

4. Check everything is connected:

   ```bash
   npm run check
   ```

   It lists any missing variables by name, confirms every table can be reached with the
   secret key, and confirms anonymous visitors are blocked. The AI variables only produce
   warnings for now.

5. Start the dashboard:

   ```bash
   npm run dev
   ```

   Open http://localhost:3000.

## Run the migrations

The SQL files in `supabase/migrations` must be run in name order, once each, in a new project.

1. In Supabase, open **SQL Editor** and click **New query**.
2. Paste the whole of `supabase/migrations/20261223000100_initial_schema.sql` and click **Run**.
3. Open a new query, paste `supabase/migrations/20261223000200_row_level_security.sql` and
   click **Run**.
4. Run `npm run check`. Every table should show `OK`.

The first file creates the tables. The second turns on row level security: logged-in users can
read and edit every table, and anonymous visitors get nothing.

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
| `npm run check` | Checks `.env.local` and the database connection |
| `npm test` | Runs the unit tests in `scripts/` with Node's built-in test runner |
| `npm run probe:gal` | Tests the GDELT Article List files for 1 July and 7 December 2026 (see below). Writes nothing to the database. |
| `npm run probe:gdelt` | Old test of the GDELT DOC 2.0 search API. That API blocked us; do not run it again. |

## Data sources

News comes from the [GDELT Project](https://www.gdeltproject.org/). GDELT data is free for any
use, including commercial use, as long as it is credited with a link to
https://www.gdeltproject.org/. The dashboard must show the same credit.

### GDELT Article List (current)

GDELT publishes one gzipped JSON-lines file per UTC minute at
`https://data.gdeltproject.org/gdeltv3/gal/YYYYMMDDHHMM00.gal.json.gz`, listing the articles it
saw (date, url, domain, title, desc, lang and more). Many minutes have no file, so a 404 is
normal. Docs: https://blog.gdeltproject.org/announcing-the-gdelt-article-list-rss-feed/.
data.gdeltproject.org has no robots.txt.

`npm run probe:gal`:

- downloads every minute of the two test days, one file at a time with a short pause;
- keeps an article only if it is English and its title + desc mention seed/pre-seed, a funding
  word and an AI word (`scripts/lib/gal-filter.ts`, tested in `gal-filter.test.ts`);
- saves only the matching articles to `data/gal-probe/<day>/matches.jsonl`, never whole files;
- stops at once on HTTP 403 or 429, or after 5 connection failures in a row;
- saves progress after every file, so running it again resumes where it stopped. Delete
  `data/gal-probe/` to start over.

### GDELT DOC 2.0 API (dropped)

The search API answered with HTTP 429 and then refused connections, even at one request a
minute. It is not used.

FinSMEs, Crunchbase and LinkedIn are never scraped.

## Rules for collected data

- `.env*` files (except `.env.example`) and the `data/` folder are git-ignored. Never commit
  keys or collected data.
- A value the source does not state is stored as null, never guessed.
- Every funding round links to at least one source article.
- FinSMEs, Crunchbase and LinkedIn are never scraped; robots.txt and crawl delays are respected.

-- Funding tracker: access rules.
-- Run after 20261223000100_initial_schema.sql.
--
-- Logged-in users (role "authenticated") can read and edit every table.
-- Anonymous visitors (role "anon", the publishable key without a login) get nothing:
-- their table privileges are revoked and no policy lets them through.
-- The collection scripts use the secret key (role "service_role"), which bypasses RLS.

-- 1. Turn on row level security everywhere.
alter table public.raw_articles    enable row level security;
alter table public.startups        enable row level security;
alter table public.funding_rounds  enable row level security;
alter table public.investors       enable row level security;
alter table public.round_investors enable row level security;
alter table public.round_sources   enable row level security;
alter table public.crawl_progress  enable row level security;

-- 2. Table privileges. Supabase grants anon access to new tables by default; take it away.
revoke all on table
  public.raw_articles, public.startups, public.funding_rounds, public.investors,
  public.round_investors, public.round_sources, public.crawl_progress
from anon;

grant select, insert, update, delete on table
  public.raw_articles, public.startups, public.funding_rounds, public.investors,
  public.round_investors, public.round_sources, public.crawl_progress
to authenticated;

grant all on table
  public.raw_articles, public.startups, public.funding_rounds, public.investors,
  public.round_investors, public.round_sources, public.crawl_progress
to service_role;

-- 3. Policies: any logged-in user can read, add, change and delete rows.
-- Public sign-ups must be turned off in Supabase (see README), so only users
-- you add by hand can log in.
create policy "Logged-in users can read and edit"
  on public.raw_articles for all to authenticated using (true) with check (true);

create policy "Logged-in users can read and edit"
  on public.startups for all to authenticated using (true) with check (true);

create policy "Logged-in users can read and edit"
  on public.funding_rounds for all to authenticated using (true) with check (true);

create policy "Logged-in users can read and edit"
  on public.investors for all to authenticated using (true) with check (true);

create policy "Logged-in users can read and edit"
  on public.round_investors for all to authenticated using (true) with check (true);

create policy "Logged-in users can read and edit"
  on public.round_sources for all to authenticated using (true) with check (true);

create policy "Logged-in users can read and edit"
  on public.crawl_progress for all to authenticated using (true) with check (true);

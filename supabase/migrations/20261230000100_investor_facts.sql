-- The filters AI, B2B, Geography, Voice AI, Leads rounds, Has early deals, Check status and "Our
-- requirements" on the dashboard's All and Investors tabs. Their data is only in public.investors,
-- so this file matches those investors to all_investors and keeps the answers in a table.
-- Run after 20261229000300_master_all.sql. It changes no data in existing tables. Safe to run twice.
-- (To run 20261229000200 again later, first run: drop view if exists public.master_all,
-- public.master_investor_list cascade; then 20261229000200, 20261229000300 and this file.)
--
-- The last statement fills the table and shows how many investors were matched. To do that again
-- (after npm run import:master, qualify, scan:fit, ...): npm run refresh:facts.
--
-- Logged-in users can only read; anonymous visitors get nothing.

begin;

-- 1. The table: one row per all_investors id. The values are the texts the dashboard shows.

create table if not exists public.all_investor_facts (
  id           integer primary key references public.all_investors (id) on delete cascade,
  -- 'website' or 'name': how it was matched. Else why it was not: 'none' (no candidate),
  -- 'uncertain' (more than one candidate) or 'other_website' (same name, another website).
  match        text not null check (match in ('website', 'name', 'none', 'uncertain', 'other_website')),
  investor_id  uuid, -- the matched row of public.investors
  ai           text not null default 'Not stated',
  b2b          text not null default 'Not stated',
  geography    text not null default 'Not stated',
  voice_ai     text not null default 'Not stated',
  leads        text not null default 'Not stated',
  early_deals  text not null default 'Not stated',
  check_status text not null default 'Not stated',
  requirements boolean not null default false,
  refreshed_at timestamptz not null default now(),
  check ((investor_id is not null) = (match in ('website', 'name')))
);
alter table public.all_investor_facts enable row level security;
revoke all on table public.all_investor_facts from public, anon, authenticated;
grant select on table public.all_investor_facts to authenticated;
grant all on table public.all_investor_facts to service_role;
drop policy if exists "Logged-in users can read" on public.all_investor_facts;
create policy "Logged-in users can read" on public.all_investor_facts for select to authenticated using (true);

-- The menu values with their counts for the tabs All and Investors. Counting every row takes a second or
-- more and does not depend on the chosen filters, so refresh_investor_facts() saves them here.
create table if not exists public.master_saved_menus (
  list     text primary key check (list in ('all', 'investors')),
  menus    jsonb not null,
  saved_at timestamptz not null default now()
);
alter table public.master_saved_menus enable row level security;
revoke all on table public.master_saved_menus from public, anon, authenticated;
grant select on table public.master_saved_menus to authenticated;
grant all on table public.master_saved_menus to service_role;
drop policy if exists "Logged-in users can read" on public.master_saved_menus;
create policy "Logged-in users can read" on public.master_saved_menus for select to authenticated using (true);

-- 2. Matching keys. The same rules as hostOf (shared/lib/verify/website.ts) and normalizeName
-- (shared/lib/collect/names.ts): change them together. They have no "set search_path", so
-- that Postgres can work them out in place, which is much quicker; they use built-in functions only.

create or replace function public.master_host(url text)
returns text
language sql immutable parallel safe
as $$
  select nullif(regexp_replace(lower(substring(btrim(url) from '^[hH][tT][tT][pP][sS]?://(?:[^/?#@]*@)?([^/:?#]+)')), '^www\.', ''), '')
$$;

create or replace function public.master_name_key(name text)
returns text
language sql immutable parallel safe
as $$
  select nullif(regexp_replace(
    btrim(regexp_replace(
      replace(lower(regexp_replace(normalize(name, nfkd), '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe2f]+', '', 'g')), '&', ' and '),
      -- Everything that is no letter or digit; written out, so it does not depend on the database's locale.
      '[\u0001-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u00bf\u00d7\u00f7\u2000-\u206f\u20a0-\u20cf\u2100-\u2bff\u3000-\u303f\U0001f000-\U0001faff]+', ' ', 'g')),
    '( (inc|incorporated|ltd|limited|llc|plc|pvt|private|corp|corporation|co|company|gmbh|fz|fzc|fzco|fze|fzllc|llp|pty))+$', ''), '')
$$;

revoke all on function public.master_host(text), public.master_name_key(text) from public, anon, authenticated, service_role;

-- 3. Fills the table again and returns the counts. security definer: it reads the view
-- investor_search, which service_role may not. Only service_role may call it.

create or replace function public.refresh_investor_facts()
returns table (result text, rows bigint)
language plpgsql volatile security definer
set search_path = ''
set statement_timeout = '180s'
as $$
begin
  -- One refresh at a time. Readers see the old rows until this one is done.
  lock table public.all_investor_facts in share row exclusive mode;
  delete from public.all_investor_facts;

  insert into public.all_investor_facts
    (id, match, investor_id, ai, b2b, geography, voice_ai, leads, early_deals, check_status, requirements)
  with master as materialized (
    select a.id, public.master_host(a.website) as host, a.name, a.other_names, a.other_websites from public.all_investors a
  ),
  known as materialized (
    select i.id, public.master_host(i.website) as host, public.master_name_key(i.name) as name_key from public.investors i
  ),
  -- Website first.
  host_pairs as materialized (
    select m.id, k.id as investor_id from master m join known k on k.host = m.host
  ),
  -- Then the name or another name, for those the website says nothing about.
  names as materialized (
    select distinct m.id, m.host, m.other_websites, public.master_name_key(n.name) as name_key
    from master m
    cross join lateral regexp_split_to_table(concat_ws('; ', m.name, m.other_names), ';\s*') as n(name)
    where not exists (select 1 from host_pairs h where h.id = m.id)
  ),
  name_pairs as materialized (
    select n.id, k.id as investor_id,
      -- The same site when equal or a subdomain; one of the investor's other websites counts too.
      bool_and(k.host is null or n.host is null or not exists (
        select 1
        from regexp_split_to_table(concat_ws('; ', 'https://' || n.host, n.other_websites), ';\s*') as w(url)
        cross join lateral (select public.master_host(w.url) as host) s
        where s.host = k.host or s.host like '%.' || k.host or k.host like '%.' || s.host
      ) is false) as same_site
    from names n
    join known k on k.name_key = n.name_key
    where not exists (select 1 from host_pairs h where h.investor_id = k.id)
    group by n.id, k.id
  ),
  pairs as (
    select h.id, h.investor_id, 'website' as match from host_pairs h
    union all
    select p.id, p.investor_id, case when p.same_site then 'name' else 'other_website' end from name_pairs p
  ),
  -- Certain only when neither side has a second candidate.
  counted as (
    select p.*, count(*) over (partition by p.id) as investors, count(*) over (partition by p.investor_id) as masters from pairs p
  ),
  decided as (
    select c.id,
      case when bool_or(c.investors > 1 or c.masters > 1) then 'uncertain' else min(c.match) end as match,
      min(c.investor_id::text)::uuid as investor_id
    from counted c
    group by c.id
  ),
  -- The rules of the AI-checked tab: the view investor_search, and REQUIREMENTS and the filters
  -- in src/lib/investors/filters.ts.
  answers as (
    select s.id,
      case when s.is_ai then 'Yes' else 'Not stated' end as ai,
      case s.is_b2b when true then 'Yes' when false then 'Consumer only' else 'Not stated' end as b2b,
      case s.geography when 'global' then 'Global' when 'multi_region' then 'Several regions' when 'limited' then 'One region only' else 'Not stated' end as geography,
      case s.voice_ai when 'yes' then 'Yes' when 'not_found' then 'Not found on website' else 'Not checked' end as voice_ai,
      case when s.leads_rounds is null then 'Not stated'
        when s.leads_rounds ilike 'yes%' or s.leads_rounds ilike 'we lead%' then 'Yes' else 'Other answer' end as leads,
      case when s.deals > 0 then 'Yes' else 'No' end as early_deals,
      case s.check_status when 'confirmed' then 'Confirmed' when 'needs_review' then 'Needs review' else 'Unchecked' end as check_status,
      coalesce(s.is_early and s.is_ai and s.is_b2b is not false and s.geography <> 'limited' and s.fit_status <> 'not_fit', false) as requirements
    from public.investor_search s
  )
  select m.id, case when d.match in ('website', 'name') and a.id is null then 'none' else coalesce(d.match, 'none') end, a.id,
    coalesce(a.ai, 'Not stated'), coalesce(a.b2b, 'Not stated'), coalesce(a.geography, 'Not stated'), coalesce(a.voice_ai, 'Not stated'),
    coalesce(a.leads, 'Not stated'), coalesce(a.early_deals, 'Not stated'), coalesce(a.check_status, 'Not stated'), coalesce(a.requirements, false)
  from master m
  left join decided d on d.id = m.id
  left join answers a on a.id = d.investor_id and d.match in ('website', 'name');

  insert into public.master_saved_menus as saved (list, menus)
  values ('all', public.master_count_all_menus()), ('investors', public.master_count_investor_menus())
  on conflict (list) do update set menus = excluded.menus, saved_at = now();

  return query
    select 'Matched by website'::text, count(*) from public.all_investor_facts f where f.match = 'website'
    union all select 'Matched by name', count(*) from public.all_investor_facts f where f.match = 'name'
    union all select 'Unmatched: more than one candidate', count(*) from public.all_investor_facts f where f.match = 'uncertain'
    union all select 'Unmatched: same name, other website', count(*) from public.all_investor_facts f where f.match = 'other_website'
    union all select 'Unmatched: not in the investors table', count(*) from public.all_investor_facts f where f.match = 'none'
    union all select 'Match our requirements', count(*) from public.all_investor_facts f where f.requirements
    union all select 'Rows of the investors table without a match', count(*) from public.investors i
      where not exists (select 1 from public.all_investor_facts f where f.investor_id = i.id);
end
$$;
revoke all on function public.refresh_investor_facts() from public, anon, authenticated;
grant execute on function public.refresh_investor_facts() to service_role;

-- 4. The views. master_investor_list: the Investors tab, i.e. master_investors with the new columns.
-- master_all: as in 20261229000300, with the new columns at the end. The table is joined after the
-- union: inside it, Postgres could no longer read the lists in the order of their indexes.
-- A record without a row in the table is not stated.

create or replace view public.master_investor_list with (security_invoker = true) as
select i.*,
  coalesce(f.ai, 'Not stated') as ai,
  coalesce(f.b2b, 'Not stated') as b2b,
  coalesce(f.geography, 'Not stated') as geography,
  coalesce(f.voice_ai, 'Not stated') as voice_ai,
  coalesce(f.leads, 'Not stated') as leads,
  coalesce(f.early_deals, 'Not stated') as early_deals,
  coalesce(f.check_status, 'Not stated') as check_status,
  coalesce(f.requirements, false) as requirements
from public.master_investors i
left join public.all_investor_facts f on f.id = i.id;

create or replace view public.master_all with (security_invoker = true) as
select
  u.record_type, u.source_table, u.source_id, u.name, u.category, u.firm, u.website, u.emails, u.linkedin, u.country, u.stage,
  u.sectors, u.amount, u.fit_status, u.sources, u.times_found, u.country_key, u.category_list, u.search_text, u.match_text,
  u.stage_list, u.fit_key, u.source_list,
  coalesce(f.ai, 'Not stated') as ai,
  coalesce(f.b2b, 'Not stated') as b2b,
  coalesce(f.geography, 'Not stated') as geography,
  coalesce(f.voice_ai, 'Not stated') as voice_ai,
  coalesce(f.leads, 'Not stated') as leads,
  coalesce(f.early_deals, 'Not stated') as early_deals,
  coalesce(f.check_status, 'Not stated') as check_status,
  coalesce(f.requirements, false) as requirements
from (
  select
    'Investor'::text as record_type, 'all_investors'::text as source_table, i.id as source_id,
    i.name, i.category, null::text as firm, i.website, i.emails, i.linkedin, i.country, i.stages as stage,
    i.sectors, i.check_size as amount, i.fit_status, i.sources, i.times_found,
    i.country_key, array[i.category_key] as category_list, i.search_text,
    coalesce(i.name, '') || ' ' || coalesce(i.website, '') || ' ' || coalesce(i.emails, '') as match_text,
    i.stage_list, i.fit_key, i.source_list, i.id as investor_id
  from public.master_investors i
  union all
  select
    'Person / Angel'::text, 'all_people'::text, p.id,
    p.name, p.category, p.firm, p.website, p.emails, p.linkedin, p.country, p.stages,
    p.sectors, p.check_size, p.fit_status, p.sources, p.times_found,
    p.country_key, array[p.category_key],
    coalesce(p.name, '') || ' ' || coalesce(p.firm, '') || ' ' || coalesce(p.website, '') || ' ' || coalesce(p.emails, ''),
    coalesce(p.name, '') || ' ' || coalesce(p.firm, '') || ' ' || coalesce(p.website, '') || ' ' || coalesce(p.emails, ''),
    p.stage_list, coalesce(p.fit_status, 'Not stated'), p.source_list, null::integer
  from public.master_people p
  union all
  select
    'Funded company'::text, 'all_companies'::text, c.id,
    c.name, null::text, null::text, c.website, c.emails, c.linkedin, c.country, c.latest_round,
    c.sectors, '$' || trim(to_char(c.latest_amount_usd, 'FM999,999,999,999,999')), null::text, c.sources, c.times_found,
    c.country_key, array['Not stated'::text], c.search_text,
    coalesce(c.name, '') || ' ' || coalesce(c.website, '') || ' ' || coalesce(c.emails, ''),
    array[c.round_key], 'Not stated'::text, c.source_list, null::integer
  from public.master_companies c
  union all
  select
    'Grant / Credit / Program'::text, 'all_programs'::text, g.id,
    g.name, g.type, g.provider, g.link, null::text, null::text, null::text, null::text,
    null::text, g.offer, null::text, g.sources, g.times_found,
    'Not stated'::text, g.type_list,
    coalesce(g.name, '') || ' ' || coalesce(g.provider, '') || ' ' || coalesce(g.link, ''),
    coalesce(g.name, '') || ' ' || coalesce(g.provider, '') || ' ' || coalesce(g.link, ''),
    array['Not stated'::text], 'Not stated'::text, g.source_list, null::integer
  from public.master_programs g
) u
left join public.all_investor_facts f on f.id = u.investor_id;

-- 5. The menus: {"ai": [["Yes", 12], ...], ...}.
-- master_fact_menus:     the new filters, for a list of `total` records; everyone the table says nothing
--                        about is not stated.
-- master_count_investor_menus: counts for the Investors tab: master_menus('investors') and the new filters.
-- master_count_all_menus:      counts for the All tab, now with every filter.
-- master_investor_menus and master_all_menus: what the dashboard calls. They give the saved counts, and
--                        count only when nothing is saved yet.

create or replace function public.master_fact_menus(total bigint)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with stated as materialized (
    select x.menu, x.value, count(*) as n
    from public.all_investor_facts f
    cross join lateral (values
      ('ai', f.ai), ('b2b', f.b2b), ('geography', f.geography), ('voice', f.voice_ai),
      ('leads', f.leads), ('deals', f.early_deals), ('check', f.check_status)
    ) as x(menu, value)
    where x.value <> 'Not stated'
    group by 1, 2
  )
  select jsonb_object_agg(m.menu, m.choices)
  from (
    select v.menu, jsonb_agg(jsonb_build_array(v.value, v.n) order by v.n desc, v.value) as choices
    from (
      select s.menu, s.value, s.n from stated s
      union all
      select k.menu, 'Not stated', total - coalesce((select sum(s.n) from stated s where s.menu = k.menu), 0)
      from unnest(array['ai', 'b2b', 'geography', 'voice', 'leads', 'deals', 'check']) as k(menu)
    ) v
    group by v.menu
  ) m
$$;

create or replace function public.master_count_investor_menus()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select public.master_menus('investors') || public.master_fact_menus((select count(*) from public.all_investors))
$$;

create or replace function public.master_count_all_menus()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  -- Reads the lists once: every combination with its number of rows, then one menu at a time.
  with grouped as materialized (
    select a.record_type, a.country_key, a.category_list, a.stage_list, a.fit_key, a.source_list, count(*) as n
    from public.master_all a
    group by 1, 2, 3, 4, 5, 6
  )
  select coalesce(jsonb_object_agg(m.menu, m.choices), '{}'::jsonb) || public.master_fact_menus((select sum(g.n)::bigint from grouped g))
  from (
    select v.menu, jsonb_agg(jsonb_build_array(v.value, v.n) order by v.n desc, v.value) as choices
    from (
      select 'record' as menu, g.record_type as value, sum(g.n) as n from grouped g group by 2
      union all select 'country', g.country_key, sum(g.n) from grouped g group by 2
      union all select 'fit', g.fit_key, sum(g.n) from grouped g group by 2
      union all select 'category', s.v, sum(g.n) from grouped g, unnest(g.category_list) s(v) group by 2
      union all select 'stage', s.v, sum(g.n) from grouped g, unnest(g.stage_list) s(v) group by 2
      union all select 'source', s.v, sum(g.n) from grouped g, unnest(g.source_list) s(v) group by 2
    ) v
    group by v.menu
  ) m
$$;

create or replace function public.master_investor_menus()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select coalesce((select s.menus from public.master_saved_menus s where s.list = 'investors'), public.master_count_investor_menus())
$$;

create or replace function public.master_all_menus()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select coalesce((select s.menus from public.master_saved_menus s where s.list = 'all'), public.master_count_all_menus())
$$;

-- Again, in case this file is run on views and functions made anew.
revoke all on table public.master_investor_list, public.master_all from public, anon, authenticated, service_role;
grant select on table public.master_investor_list, public.master_all to authenticated;
revoke all on function public.master_fact_menus(bigint), public.master_count_investor_menus(), public.master_count_all_menus(), public.master_investor_menus(), public.master_all_menus() from public, anon, authenticated, service_role;
grant execute on function public.master_fact_menus(bigint), public.master_count_investor_menus(), public.master_count_all_menus(), public.master_investor_menus(), public.master_all_menus() to authenticated;

commit;

-- Lets the API see the new columns and functions at once.
notify pgrst, 'reload schema';

-- Fills the table and shows the counts.
select * from public.refresh_investor_facts();

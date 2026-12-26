-- Funding tracker: the view behind the dashboard, one row per investor.
-- Run after 20261226000100_investor_likely_directories.sql. Safe to run again.
--
-- security_invoker = on: the view reads public.investors as the logged-in user, so its row
-- level security applies. Only logged-in users may select from it; anon gets nothing.
--
-- is_early, is_ai: true when something shows it, null when nothing does (not stated, never "no").
-- is_b2b:          true when shown, false only for b2b = consumer_only, null when not stated.
-- geography:       investors.geo_scope first, then the saved fit_evidence checks.
--
-- From directory_data only "source" -> values (stage, verticals, about) is read, never the
-- original rows: an angel's employer industry is not an investment focus. The patterns follow
-- shared/lib/directory/claims.ts and STAGE_PATTERNS in shared/lib/verify/answers.ts: change
-- them together.

create or replace view public.investor_search
with (security_invoker = on) as
select
  i.id,
  i.name,
  i.type,
  i.country,
  i.website,
  i.linkedin_url,
  i.apply_url,
  i.contact_names,
  i.verticals,
  i.check_size,
  i.leads_rounds,
  i.geo_note,
  i.founder_notes,
  i.early_startups,
  i.early_deal_count,
  i.voice_ai,
  i.voice_startups,
  i.check_status,
  i.fit_status,
  i.fit_reason,
  i.directory_source,
  -- The investor's own stages, else the ones an investor list names.
  case when cardinality(i.stages) > 0 then i.stages else listed.stages end as stages,
  case
    when i.stages && array['pre_seed', 'seed']
      or i.early_deal_count > 0
      or listed.stages && array['pre_seed', 'seed']
      or list.stage_text ~ '\midea\M|\mfirst[- ]che(ck|que)\M'
    then true
  end as is_early,
  case
    when i.ai_focus = 'yes'
      or i.early_deal_count > 0
      or i.voice_ai = 'yes'
      or topics.text ~ '\m(ai|artificial intelligence|machine learning)\M'
    then true
  end as is_ai,
  flags.b2b as is_b2b,
  case
    when i.geo_scope in ('global', 'multi_region', 'limited') then i.geo_scope
    when saved.geography in ('global', 'multi_region', 'limited') then saved.geography
    else 'not_stated'
  end as geography,
  -- Default order of the dashboard: fit, likely, the rest, not_fit last; then b2b_shown, deals.
  case i.fit_status when 'fit' then 0 when 'likely' then 1 when 'not_fit' then 3 else 2 end as fit_rank,
  coalesce(flags.b2b, false) as b2b_shown,
  coalesce(i.early_deal_count, 0) as deals,
  -- For the text search box.
  lower(concat_ws(' ',
    i.name, i.website, i.country, i.geo_note, i.founder_notes, i.check_size,
    array_to_string(i.contact_names, ' '), array_to_string(i.verticals, ' '), array_to_string(i.focus, ' '),
    array_to_string(i.early_startups, ' '), array_to_string(i.voice_startups, ' ')
  )) as search_text
from public.investors i
-- The values texts of every list, joined once per investor so each pattern runs once.
-- "offset 0" keeps Postgres from working the same text out again for every use.
cross join lateral (
  select
    lower(string_agg(x.item #>> '{}', ' | ') filter (where v.kind <> 'verticals')) as stage_text,
    lower(string_agg(x.item #>> '{}', ' | ') filter (where v.kind <> 'stage')) as topic_text
  from jsonb_each(case when jsonb_typeof(i.directory_data) = 'object' then i.directory_data end) as e(source, entry)
  cross join lateral (values
    ('stage', e.entry #> '{values,stage}'),
    ('verticals', e.entry #> '{values,verticals}'),
    ('about', e.entry #> '{values,about}')
  ) as v(kind, items)
  cross join lateral jsonb_array_elements(case when jsonb_typeof(v.items) = 'array' then v.items end) as x(item)
  where jsonb_typeof(x.item) = 'string'
) list
cross join lateral (
  -- "pre-Series A" and "post-seed" name no stage we use.
  select case when list.stage_text is not null then
    regexp_replace(list.stage_text, '\m((pre|post)[- ]series [a-z]|post[- ]seed)\M', ' ', 'g')
  end as text
  offset 0
) stage
cross join lateral (
  select case when stage.text is not null then nullif(array_remove(array[
    case when stage.text ~ 'pre[- ]?seed' then 'pre_seed' end,
    case when regexp_replace(stage.text, 'pre[- ]?seed', ' ', 'g') ~ '\mseed\M' then 'seed' end,
    case when stage.text ~ 'series a\M' then 'series_a' end,
    case when stage.text ~ 'series b\M' then 'series_b' end,
    case when stage.text ~ 'growth|late[- ]stage|series [c-f]\M' then 'growth' end
  ], null), '{}') end as stages
  offset 0
) listed
cross join lateral (
  select replace(lower(concat_ws(' | ',
    array_to_string(i.verticals, ' | '), array_to_string(i.focus, ' | '), list.topic_text)), '_', ' ') as text
  offset 0
) topics
cross join lateral (
  select case
    when i.b2b = 'consumer_only' then false
    when i.b2b = 'yes' or topics.text ~ '\m(b2b|saas|enterprise software)\M' then true
  end as b2b
  offset 0
) flags
cross join lateral (
  -- A check is {"value", "source"}; evidence saved by older runs holds the value itself.
  select coalesce(i.fit_evidence #>> '{checks,geography,value}', i.fit_evidence #>> '{checks,geography}') as geography
  offset 0
) saved;

-- Supabase grants new views to its API roles by default: take that away, then allow reading
-- to logged-in users only.
revoke all on table public.investor_search from public, anon, authenticated, service_role;
grant select on table public.investor_search to authenticated;

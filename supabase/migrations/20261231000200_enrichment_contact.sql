-- Four new columns for the "Enrichment" list, from data/enrichment/investors.csv: why to contact an
-- investor, how, where, and its link to Pakistan. Filled by npm run import:enrichment.
-- Run after 20261231000100_enrichment.sql. Safe to run twice. When you run 20261231000100 again,
-- run this file again too: that one makes the view without the new columns.
--
-- It changes no saved row and no other table. The access rules stay the same: logged-in users can
-- only read, only the secret key can write, nothing for anon.

begin;

alter table public.db_enrichment
  add column if not exists why_contact text,
  add column if not exists how_to_contact text,
  add column if not exists contact_link text, -- a web address, sometimes an email address
  add column if not exists pakistan_link text;

-- The same view with the four columns at the end, the only place where "create or replace" can add them.
create or replace view public.db_view_enrichment with (security_invoker = true) as
select e.id as record_id, e.investor as name, e.rank, e.priority, e.score, e.investor, e.type, e.country, e.website, e.linkedin, e.check_size,
  e.partner, e.role, e.email, e.email_status, e.note, e.source, e.checked_at,
  nullif(concat_ws(' – ', e.partner, e.role), '') as partner_and_role,
  -- For the filters.
  coalesce(e.type, 'Not stated') as type_name,
  coalesce(e.source, 'Not stated') as source_name,
  coalesce(string_to_array(e.country, ', '), array['Not stated']) as country_list,
  e.linkedin is not null as has_linkedin,
  -- For the order and the search box.
  case e.priority when 'First' then 1 else 2 end as priority_rank,
  case e.email_status when 'Valid' then 1 when 'Unsure' then 2 when 'Invalid' then 3 when 'Not found' then 4 else 5 end as status_rank,
  concat_ws(' ', e.investor, e.partner, e.email) as search_text,
  e.why_contact, e.how_to_contact, e.contact_link, e.pakistan_link
from public.db_enrichment e;
revoke all on table public.db_view_enrichment from public, anon, authenticated, service_role;
grant select on table public.db_view_enrichment to authenticated;

commit;

-- Lets the API see the new columns at once.
notify pgrst, 'reload schema';

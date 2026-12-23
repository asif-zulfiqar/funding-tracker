-- Funding tracker: token and search use per AI model.
-- Run after 20261223000300_investor_details_resources_tasks.sql.
-- npm run collect adds to these totals after every call, so its --max-tokens limit per model
-- holds across runs, and a model whose free quota is used up is not called again.

create table public.model_usage (
  model         text primary key,
  tokens_used   bigint not null default 0,
  searches_used integer not null default 0,
  -- Set when the API answered AllocationQuota.FreeTierOnly (free quota used up).
  exhausted_at  timestamptz,
  updated_at    timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  constraint model_usage_model_check check (btrim(model) <> ''),
  constraint model_usage_tokens_used_check check (tokens_used >= 0),
  constraint model_usage_searches_used_check check (searches_used >= 0)
);

-- Same access rules as the other tables: logged-in users read and edit,
-- anonymous visitors get nothing, the scripts' secret key bypasses RLS.
alter table public.model_usage enable row level security;

revoke all on table public.model_usage from anon;
grant select, insert, update, delete on table public.model_usage to authenticated;
grant all on table public.model_usage to service_role;

create policy "Logged-in users can read and edit"
  on public.model_usage for all to authenticated using (true) with check (true);

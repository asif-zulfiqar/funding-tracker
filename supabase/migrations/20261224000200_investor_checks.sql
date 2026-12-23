-- Funding tracker: website checks for VC firms (npm run verify).
-- Run after 20261224000100_model_usage.sql.
-- Allowed values in the check constraints must match shared/constants.ts.
-- linkedin_url, contact_url and portfolio_url are saved only when linked on the firm's own
-- website. No personal email or phone is ever stored.

alter table public.investors
  add column invests_in      text[],
  add column linkedin_url    text,
  add column contact_url     text,
  add column portfolio_url   text,
  add column last_investment text, -- as the firm's site states it, e.g. "Acme (Nov 2026)"
  add column check_status    text not null default 'unchecked',
  add column check_reason    text,
  add column check_evidence  jsonb, -- pages fetched and the verified quotes behind each answer
  add column checked_at      timestamptz;

alter table public.investors
  add constraint investors_invests_in_check
    check (
      invests_in is null
      or cardinality(invests_in) = 0
      or array_to_string(invests_in, ',') ~ '^[A-Z]{2}(,[A-Z]{2})*$'
    ),
  add constraint investors_linkedin_url_check check (linkedin_url ~* '^https?://([a-z0-9-]+\.)*linkedin\.com/'),
  add constraint investors_contact_url_check check (contact_url ~* '^https?://'),
  add constraint investors_portfolio_url_check check (portfolio_url ~* '^https?://'),
  add constraint investors_check_status_check
    check (check_status in ('unchecked', 'confirmed', 'needs_review'));

create index investors_check_status_idx on public.investors (check_status);
create index investors_invests_in_idx on public.investors using gin (invests_in);

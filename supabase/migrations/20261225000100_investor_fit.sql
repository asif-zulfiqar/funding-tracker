-- Funding tracker: early-stage investors and whether they fit (npm run import:early, npm run qualify).
-- Run after 20261224000300_investor_voice_ai.sql.
-- Allowed values in the check constraints must match shared/constants.ts
-- (GEO_SCOPES, B2B_VALUES, AI_FOCUS_VALUES, FIT_STATUSES).
--
-- From data/early-stage-investors.csv (import:early): early_startups, early_deal_count,
-- last_early_deal, sector_note, geo_note, apply_url.
-- From the investor's own website (qualify; every answer backed by a quote found on the page):
-- geo_scope, b2b, ai_focus, and geo_note / apply_url when still empty.
-- fit_status is decided in code: fit, not_fit, review (with the missing points), unchecked.

alter table public.investors
  add column early_startups   text[],
  add column early_deal_count integer,
  add column last_early_deal  text, -- as the file gives it, e.g. "2026-09"
  add column sector_note      text,
  add column geo_scope        text,
  add column geo_note         text,
  add column b2b              text,
  add column ai_focus         text,
  add column apply_url        text,
  add column fit_status       text not null default 'unchecked',
  add column fit_reason       text,
  add column fit_evidence     jsonb, -- pages read, verified quotes, dropped answers, the checks
  add column fit_checked_at   timestamptz;

alter table public.investors
  add constraint investors_early_deal_count_check check (early_deal_count >= 0),
  add constraint investors_geo_scope_check check (geo_scope in ('global', 'multi_region', 'limited', 'not_stated')),
  add constraint investors_b2b_check check (b2b in ('yes', 'consumer_only', 'not_stated')),
  add constraint investors_ai_focus_check check (ai_focus in ('yes', 'not_stated')),
  add constraint investors_apply_url_check check (apply_url ~* '^https?://'),
  add constraint investors_fit_status_check check (fit_status in ('fit', 'not_fit', 'review', 'unchecked'));

create index investors_fit_status_idx on public.investors (fit_status);
create index investors_early_deal_count_idx on public.investors (early_deal_count);

-- Funding tracker: fit_status 'likely', and columns for investor details from directories.
-- Run after 20261225000100_investor_fit.sql.
-- Allowed values in the check constraint must match shared/constants.ts (FIT_STATUSES).
--
-- likely: early stage and AI are shown and nothing rules the investor out, but its B2B focus
-- and/or geography is not stated (or its website could not be read). Decided in code.

alter table public.investors drop constraint investors_fit_status_check;
alter table public.investors
  add constraint investors_fit_status_check check (fit_status in ('fit', 'likely', 'not_fit', 'review', 'unchecked'));

alter table public.investors
  add column contact_names    text[], -- public professional names only, never an email or phone
  add column verticals        text[],
  add column check_size       text, -- as the source gives it, in its own currency
  add column leads_rounds     text,
  add column cold_investments text,
  add column founder_notes    text,
  add column directory_source text[], -- the directories the details came from
  add column directory_data   jsonb;

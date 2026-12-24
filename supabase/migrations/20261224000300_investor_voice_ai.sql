-- Funding tracker: which VC firms invest in Voice AI (npm run import:voice, npm run scan:voice).
-- Run after 20261224000200_investor_checks.sql.
-- Allowed values in the check constraint must match VOICE_AI_VALUES in shared/constants.ts.
--
-- voice_ai:         'yes' (a deal or the firm's own website shows it), 'not_found' (its website
--                   was read and shows nothing), 'not_checked' (not looked at yet)
-- voice_startups:   Voice AI startups it backed, from deals or its own website
-- voice_evidence:   a JSON array: {kind:'deal', startup, stage, date, source_url},
--                   {kind:'website', startup or phrase, page_url, snippet}, and one
--                   {kind:'scan', result, reason, pages, checked_at} per website scan
-- voice_checked_at: when npm run scan:voice looked at its website (null = not yet)

alter table public.investors
  add column voice_ai         text not null default 'not_checked',
  add column voice_startups   text[],
  add column voice_evidence   jsonb,
  add column voice_checked_at timestamptz;

alter table public.investors
  add constraint investors_voice_ai_check check (voice_ai in ('yes', 'not_found', 'not_checked')),
  add constraint investors_voice_evidence_check
    check (voice_evidence is null or jsonb_typeof(voice_evidence) = 'array');

create index investors_voice_ai_idx on public.investors (voice_ai);

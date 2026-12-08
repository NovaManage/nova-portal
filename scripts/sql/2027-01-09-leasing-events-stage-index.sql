-- Leasing Reports reads every stage change in its period, 1,000 at a time in date order. With no index for
-- that, each page scanned and sorted the whole events table again (about 2 seconds a page on the test
-- project's 25,000 events), so the page could pass the statement timeout under load (Dec 8 2026).
create index if not exists leasing_events_stage_at on public.leasing_events (at) where kind = 'stage';

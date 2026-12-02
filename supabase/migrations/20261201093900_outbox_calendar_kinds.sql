-- fh_outbox takes the two Google Calendar job kinds
-- (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md, Task 8).
--
-- Task 8 queues calendar writes (gcal_event) and busy time syncs (gcal_busy)
-- on fh_outbox so the automation worker claims, retries and completes them
-- like every other job. Production's fh_outbox_kind_check (read only check on
-- 2026-12-01) allows sms, mms, email, call, voice_drop, webhook, agent, push,
-- messenger and instagram only. A check constraint cannot be widened in
-- place: the old one has to go and the wider one take its place, in one
-- statement. That is the only statement Task 8 needs that removes something,
-- so it lives in this file on its own and 20261201094000_calendar_busy.sql
-- stays free of any removing statement. 20261201094000 refuses to apply until
-- this file has run.
--
-- The database tool asks the owner to approve this file (its text names a
-- removing statement). Apply it with the owner at the screen, or from the SQL
-- editor. Production had no fh_outbox rows on 2026-12-01, so the new check
-- validates instantly; every existing kind stays allowed. It applies twice.
-- It waits at most 5 seconds for the table lock, then gives up untouched.
set lock_timeout = '5s';

alter table public.fh_outbox
  drop constraint if exists fh_outbox_kind_check,
  add constraint fh_outbox_kind_check check (kind in ('sms', 'mms', 'email', 'call', 'voice_drop', 'webhook', 'agent', 'push',
    'messenger', 'instagram', 'gcal_event', 'gcal_busy'));

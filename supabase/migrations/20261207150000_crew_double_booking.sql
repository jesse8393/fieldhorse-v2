-- Crew can be put on two visits at the same time (flows-ops-19).
--
-- 20261027170430_schedule_crew_allocation made the database refuse a visit
-- that books someone who already has a visit at that time, so the visit
-- form could not book a small crew on two short visits at one site in a
-- morning, or an owner who is on every job. The owner chose to warn, not
-- block: the visit form names the visit in the way, with a link to it,
-- and Save goes through.
--
-- This replaces the two functions that migration added and keeps the rest:
-- * private.fh_guard_schedule_allocation still lets only an owner, admin
--   or manager assign crew or move an assigned visit, still takes only
--   active members of the visit's company, and still asks an assigned
--   visit for a start before its end. It no longer refuses an overlap.
-- * private.fh_sync_schedule_allocations no longer writes reservation rows,
--   whose exclusion constraint refused an overlap a second time. The rows
--   it wrote before stay where they are; nothing reads them.
--
-- Additive and reversible: running 20261027170430 again puts both functions
-- back as they were. Safe to run twice.
--
-- It reverses the guard the owner approved on 2026-12-03, so it waits for
-- the owner's written yes before it is applied. Until then the visit form
-- warns, and the database still refuses; the form then says so.
--
-- Before a rollback by running 20261027170430 again, write the
-- reservation rows again. While this file is in force they are not kept:
-- a visit moved or recrewed in that time still holds its old times in
-- private.fh_schedule_allocations, and the old guard would refuse other
-- visits against those times. Clear that table and fill it again from
-- public.fh_schedule, one row per visit and assigned person, from its start
-- to its end. Two visits that by then book one person at the same time are
-- refused that rewrite until one of them moves.

create or replace function private.fh_guard_schedule_allocation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  actor uuid := auth.uid();
  previous_ids uuid[] := '{}';
  next_ids uuid[] := '{}';
  allocation_org uuid;
  -- The trigger runs before an insert, an update or a removal of a visit.
  removing boolean;
  privileged boolean := coalesce(auth.jwt()->>'role', '') = 'service_role'
    or (session_user in ('postgres', 'supabase_admin') and coalesce(current_setting('role', true), 'none') in ('none', 'postgres', 'supabase_admin'));
begin
  removing := tg_op not in ('INSERT', 'UPDATE');
  if tg_op <> 'INSERT' then
    select coalesce(array_agg(distinct id order by id), '{}') into previous_ids
    from unnest(coalesce(old.assigned_user_ids, '{}') || array[old.assigned_to]) id where id is not null;
  end if;
  if removing then
    if cardinality(previous_ids) = 0 then return old; end if;
    allocation_org := old.org_id;
  else
    -- Keep legacy single-assignee writers and the crew portal compatible.
    if tg_op = 'UPDATE' and new.assigned_user_ids is not distinct from old.assigned_user_ids
       and new.assigned_to is distinct from old.assigned_to then
      new.assigned_user_ids := case when new.assigned_to is null then '{}'::uuid[] else array[new.assigned_to] end;
    elsif tg_op = 'UPDATE' and new.assigned_user_ids is not distinct from old.assigned_user_ids then
      new.assigned_user_ids := previous_ids;
    elsif tg_op = 'INSERT' and cardinality(new.assigned_user_ids) = 0 and new.assigned_to is not null then
      new.assigned_user_ids := array[new.assigned_to];
    end if;
    select coalesce(array_agg(distinct id order by id), '{}') into next_ids
    from unnest(coalesce(new.assigned_user_ids, '{}')) id where id is not null;
    new.assigned_user_ids := next_ids;
    new.assigned_to := next_ids[1];
    if tg_op = 'UPDATE' and previous_ids = next_ids
       and new.start_at is not distinct from old.start_at
       and new.end_at is not distinct from old.end_at
       and new.org_id is not distinct from old.org_id then return new; end if;
    if cardinality(previous_ids) = 0 and cardinality(next_ids) = 0 then return new; end if;
    if tg_op = 'UPDATE' and new.org_id is distinct from old.org_id then
      raise exception 'schedule_allocation_company: Clear crew before changing the company.' using errcode = '42501';
    end if;
    allocation_org := new.org_id;
  end if;

  if not privileged then
    if actor is null or allocation_org is null or not exists (
      select 1 from public.org_members m where m.org_id = allocation_org and m.user_id = actor
      and m.revoked_at is null and m.role in ('owner', 'admin', 'manager')
    ) then
      raise exception 'schedule_allocation_permission: Manager access required.' using errcode = '42501';
    end if;
  end if;
  if removing then return old; end if;
  if cardinality(next_ids) = 0 then return new; end if;
  if allocation_org is null or exists (
    select 1 from unnest(next_ids) selected_id where not exists (
      select 1 from public.org_members m where m.org_id = allocation_org
      and m.user_id = selected_id and m.revoked_at is null
    )
  ) then
    raise exception 'schedule_allocation_member: Choose active members of this company.' using errcode = '23514';
  end if;
  if new.start_at is null or new.end_at is null or new.end_at <= new.start_at then
    raise exception 'Assigned visits require a valid start and end time.' using errcode = '23514';
  end if;
  -- Someone already on another visit at this time is booked on both: the
  -- visit form has said which visit, and the person saved anyway.
  return new;
end;
$$;
revoke all on function private.fh_guard_schedule_allocation() from public, anon, authenticated;

create or replace function private.fh_sync_schedule_allocations()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  -- No reservation rows: their exclusion constraint would refuse the
  -- double booking the guard above now lets through.
  return new;
end;
$$;
revoke all on function private.fh_sync_schedule_allocations() from public, anon, authenticated;

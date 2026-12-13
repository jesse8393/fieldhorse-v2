-- Keep signed scope and approval history intact, even from stale clients.
-- A revision uses a new draft. Voiding removes the original from totals
-- without deleting evidence of what was agreed.
create or replace function public.fh_protect_change_order_approval()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if old.status not in ('approved', 'void') and old.approved_at is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    -- Preserve existing parent cascades for job and account removal.
    if pg_trigger_depth() > 1 then return old; end if;
  elsif (new.status = old.status or (old.status = 'approved' and new.status = 'void'))
      -- Account removal may transfer the creator to a company successor.
      and (new.user_id = old.user_id or current_user = 'service_role')
      and (to_jsonb(new) - 'status' - 'updated_at' - 'user_id')
        = (to_jsonb(old) - 'status' - 'updated_at' - 'user_id') then
    return new;
  end if;

  raise exception 'Approved and void change orders are locked. Create a revision instead.'
    using errcode = '23514';
end;
$$;

revoke execute on function public.fh_protect_change_order_approval() from public, anon, authenticated;

create or replace trigger fh_protect_change_order_approval
  before update or delete on public.fh_change_orders
  for each row execute function public.fh_protect_change_order_approval();

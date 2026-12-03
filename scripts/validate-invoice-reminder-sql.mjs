// The reminder mark on an invoice (20261201130000_invoice_last_reminded.sql,
// finding flows-ops-11), in a disposable PGlite database with made up rows.
// The migration is one additive column: it applies twice without error,
// leaves every existing invoice as it was with no reminder recorded, takes
// a time when a reminder goes out, and does not wake the trigger that
// guards a job's contract value.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { auditDatabase } from './audit-database.mjs'

const MIGRATION = '20261201130000_invoice_last_reminded.sql'
const sql = await readFile(new URL(`../supabase/migrations/${MIGRATION}`, import.meta.url), 'utf8')
let checks = 0
const pass = (label) => { checks++; console.log(`PASS ${label}`) }

assert.equal(/\b(delete|drop|truncate)\b/i.test(sql), false, 'the migration holds no word that asks the owner for approval')
pass('the migration holds no word that asks the owner for approval')

const statements = sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean)
assert.equal(statements.length, 2, 'two statements: the column and its comment')
assert.match(statements[0], /^alter table public\.fh_invoices\s+add column if not exists last_reminded_at timestamptz$/i)
assert.match(statements[1], /^comment on column public\.fh_invoices\.last_reminded_at is\s/i)
pass('the migration only adds one nullable column and describes it')

const db = await auditDatabase('invoicereminder')
try {
  // The table as migration 021 made it, cut down to what this check reads,
  // with a stand in for the contract trigger so a wake up would be seen.
  await db.exec(`
    create table public.fh_invoices(
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null,
      contact_id uuid,
      title text,
      amount numeric not null default 0,
      status text not null default 'draft',
      issued_at timestamptz,
      due_at timestamptz,
      updated_at timestamptz not null default now()
    );
    create table public.trigger_wakes(n int);
    insert into public.trigger_wakes values (0);
    create function public.count_budget_wake() returns trigger language plpgsql as $$
    begin update public.trigger_wakes set n = n + 1; return new; end $$;
    create trigger zzz_fh_invoice_contract_budget before insert or update of amount, contact_id, status
      on public.fh_invoices for each row execute function public.count_budget_wake();
    insert into public.fh_invoices(id, user_id, title, amount, status, issued_at)
      values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000900', 'Mobilization', 13860, 'sent', '2026-11-12T15:00:00Z');
  `)
  await db.exec(sql)
  await db.exec(sql)
  pass('the migration applies twice')

  const column = (await db.query(`select data_type, is_nullable, column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'fh_invoices' and column_name = 'last_reminded_at'`)).rows[0]
  assert.deepEqual(column, { data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null })
  pass('last_reminded_at is a nullable time with no default')

  const before = (await db.query('select title, amount, status, last_reminded_at from public.fh_invoices')).rows[0]
  assert.equal(before.title, 'Mobilization')
  assert.equal(Number(before.amount), 13860)
  assert.equal(before.status, 'sent')
  assert.equal(before.last_reminded_at, null)
  pass('an existing invoice is unchanged and reads as never reminded')

  const wakesBefore = (await db.query('select n from public.trigger_wakes')).rows[0].n
  await db.query(`update public.fh_invoices set last_reminded_at = '2026-11-28T16:30:00Z' where id = '00000000-0000-4000-8000-000000000001'`)
  const after = (await db.query('select last_reminded_at, status from public.fh_invoices')).rows[0]
  assert.equal(new Date(after.last_reminded_at).toISOString(), '2026-11-28T16:30:00.000Z')
  assert.equal(after.status, 'sent')
  pass('a reminder writes its time and leaves the status alone')
  assert.equal((await db.query('select n from public.trigger_wakes')).rows[0].n, wakesBefore)
  pass('writing the reminder time does not wake the contract value trigger')

  console.log(`${checks} checks passed`)
} finally {
  await db.close?.()
}

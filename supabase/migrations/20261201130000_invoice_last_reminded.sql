-- When the last reminder for an invoice went out (UI and UX audit,
-- finding flows-ops-11). Sending a reminder left no mark anywhere: the
-- invoice, Money and Today looked the same as before, so the owner could
-- not tell which customers had already been chased.
--
-- One nullable column, written by the send-invoice function each time an
-- invoice that is already out is emailed again (a reminder or a resend).
-- Null means no reminder has been recorded. Nothing else changes: the
-- table's row level security and triggers apply to it as they are, and
-- the budget trigger does not fire for it (it watches amount, contact_id
-- and status only).
--
-- Additive, and safe to apply more than once. To undo it, remove the
-- column: the app reads a missing value as never reminded.

alter table public.fh_invoices
  add column if not exists last_reminded_at timestamptz;

comment on column public.fh_invoices.last_reminded_at is
  'When this invoice was last emailed again after it first went out (a reminder or a resend). Null when it never was.';

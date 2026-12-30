import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, Trash2, Receipt } from 'lucide-react'
import { supabase } from '../../../lib/supabase.ts'
import { recalcCost } from '../../../lib/stages.ts'
import { moneyExact } from '../../../lib/format.ts'
import { crewLaborForContact, type CrewLabor } from '../../../lib/labor.ts'
import { toastError, toastSuccess, toastUndo } from '../../../lib/toast.ts'
import { hapticTap } from '../../../lib/haptics.ts'
import { formatDate, todayYmd } from '../../../lib/dates.ts'
import { Button, Field } from '../../../components/fh'
import { Choices, moneyInput } from '../../../screens/new/CreateShell.tsx'
import { Eyebrow } from '../../../components/v3'
import { plainError } from '../../../lib/serviceErrors.ts'
import { jobMiles, milesSubline, milesTitle, type Drive, type JobMiles } from './jobMiles.ts'

const EXPENSE_CATEGORIES = [
  { value: 'Materials', label: 'Materials' },
  { value: 'Fuel',      label: 'Fuel' },
  { value: 'Permits',   label: 'Permits' },
  { value: 'Equipment', label: 'Equipment' },
  { value: 'Other',     label: 'Other' }
]

// Exact to the cent (M-20): a $420.50 receipt read "$421".
function money(n: any) {
  return moneyExact(n)
}

/**
 * Expenses section, fh_expenses CRUD. Every mutation calls recalcCost so
 * the job's cost number stays accurate across the app. The drives logged
 * to the job (Log miles) show here too, at the IRS rate, marked as not in
 * job cost (flows-ops-x3): they are a tax deduction, not a cost. A partner
 * on a shared job reads the list; only the job's own company changes it.
 */
export default function ExpensesSection({ contact, expenses = [], userId, fetchAll, canEdit = false }: any) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    description: '',
    amount: '',
    category: 'Materials',
    expense_date: todayYmd()
  })
  const [saving, setSaving] = useState(false)
  // An expense needs an amount (forms-m3): Save says so under Amount and
  // puts focus there instead of booking $0.00.
  const [amountError, setAmountError] = useState('')
  const amountRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const [descriptionError, setDescriptionError] = useState('')
  const descriptionRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  // Closing the form gives focus back to the button that opened it (a11y-4).
  const openButtonRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (!open && wasOpen.current) openButtonRef.current?.focus()
    wasOpen.current = open
  }, [open])
  const total = expenses.reduce((s: any, e: any) => s + Number(e.amount || 0), 0)

  // Crew clock ins for this job (other org members' punches). Computed,
  // not stored, the rows live in fh_time_punches, the dollars land in
  // contact.cost via recalcCost. Shown so the operator can see WHY the
  // job's cost is higher than the expense list alone.
  const [crewLabor, setCrewLabor] = useState<CrewLabor | null>(null)
  useEffect(() => {
    let alive = true
    crewLaborForContact(contact?.id, userId).then((cl) => { if (alive) setCrewLabor(cl) })
    return () => { alive = false }
  }, [contact?.id, userId, expenses.length])

  // The drives Log miles filed to this job, read fresh each time the tab
  // opens. Any member of the company can read them (org RLS).
  const [miles, setMiles] = useState<JobMiles | null>(null)
  useEffect(() => {
    let alive = true
    if (!contact?.id) return
    supabase.from('fh_mileage').select('miles, drove_on').eq('contact_id', contact.id)
      .then(({ data, error }) => { if (alive && !error) setMiles(jobMiles((data ?? []) as Drive[])) })
    return () => { alive = false }
  }, [contact?.id])

  useEffect(() => {
    if (!open) { setAmountError(''); setDescriptionError('') }
    if (!open) setForm({
      description: '',
      amount: '',
      category: 'Materials',
      expense_date: todayYmd()
    })
  }, [open])

  async function save() {
    if (saving) return
    // Save stays live and says what is missing under the field (forms-r2).
    if (!form.description.trim()) {
      setDescriptionError('Enter what it was for, such as Rebar and ties.')
      descriptionRef.current?.focus()
      return
    }
    const amount = Number(form.amount)
    if (!form.amount.trim() || !Number.isFinite(amount) || amount <= 0) {
      setAmountError('Enter an amount, such as 84.50.')
      amountRef.current?.focus()
      return
    }
    setSaving(true)
    const { error } = await supabase.from('fh_expenses').insert({
      user_id: userId,
      contact_id: contact.id,
      description: form.description,
      amount,
      category: form.category,
      expense_date: form.expense_date
    })
    if (error) {
      toastError("Couldn't add expense", plainError(error, 'Try again.'))
      setSaving(false)
      return
    }
    await recalcCost(contact.id, userId)
    setSaving(false)
    setOpen(false)
    fetchAll?.()
  }

  async function remove(id: any) {
    hapticTap()
    const snapshot = expenses.find((e: any) => e.id === id)
    // By id, with the row asked back: an expense a teammate logged carries
    // their id, so a user filter matched nothing and still said removed.
    const { data: removed, error } = await supabase.from('fh_expenses').delete().eq('id', id).eq('contact_id', contact.id).select('id')
    if (error) { toastError("Couldn't delete", plainError(error, 'Try again.')); return }
    if (!removed?.length) {
      toastError("Couldn't delete", 'This expense was not removed. It may be gone already, or you may not have access to it.')
      fetchAll?.()
      return
    }
    await recalcCost(contact.id, userId)
    fetchAll?.()
    toastUndo('Expense removed', {
      description: snapshot
        ? `${snapshot.description || 'Expense'} · ${money(snapshot.amount)}`
        : 'Tap Undo to restore',
      onUndo: async () => {
        if (!snapshot) return
        const { error: insErr } = await supabase.from('fh_expenses').insert(snapshot)
        if (insErr) { toastError("Couldn't undo", plainError(insErr, 'Try again.')); return }
        await recalcCost(contact.id, userId)
        fetchAll?.()
        toastSuccess('Restored', snapshot.description || '')
      }
    })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 24px 24px' }}>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Eyebrow>
          Expenses
        </Eyebrow>
        <span style={{
          fontFamily: 'var(--font-body)', fontSize: 12,
          color: 'var(--v3-text-muted)', fontVariantNumeric: 'tabular-nums'
        }}>
          Total{' '}
          <strong style={{ color: 'var(--v3-primary-text)', fontWeight: 700 }}>
            {money(total)}
          </strong>
        </span>
      </div>

      {/* Crew labor, clock in time from team members, priced at their
          punch rate. Counted into job cost automatically. */}
      {crewLabor && crewLabor.punches > 0 && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
          padding: '12px 12px', borderRadius: 10,
          background: 'var(--v3-surface-2)', border: '1px solid var(--v3-border)'
        }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 600, color: 'var(--v3-text)' }}>
              Crew labor · {crewLabor.hours.toFixed(1)}h
            </div>
            <div style={{ fontSize: 12, color: 'var(--v3-text-muted)', marginTop: 2 }}>
              {crewLabor.punches} clock in{crewLabor.punches === 1 ? '' : 's'}
              {crewLabor.unratedHours > 0.05
                ? ` · ${crewLabor.unratedHours.toFixed(1)}h missing a rate. Set rates in Timesheets`
                : ' · counted in job cost'}
            </div>
          </div>
          <span style={{
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
            color: 'var(--v3-primary-text)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap'
          }}>
            {money(crewLabor.cost)}
          </span>
        </div>
      )}

      {/* Miles driven for this job, at the IRS rate. Not part of job cost,
          and the line says so (flows-ops-x3). */}
      {miles && (
        <div role="group" aria-label="Miles on this job" style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
          padding: '12px 12px', borderRadius: 10,
          background: 'var(--v3-surface-2)', border: '1px solid var(--v3-border)'
        }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 600, color: 'var(--v3-text)' }}>
              {milesTitle(miles)}
            </div>
            <div style={{ fontSize: 12, color: 'var(--v3-text-muted)', marginTop: 2 }}>
              {milesSubline(miles)}
            </div>
          </div>
          {miles.deduction != null && (
            <span style={{
              fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
              color: 'var(--v3-text)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap'
            }}>
              {money(miles.deduction)}
            </span>
          )}
        </div>
      )}

      {canEdit && <motion.button
        ref={openButtonRef}
        type="button"
        whileTap={{ scale: 0.98 }}
        aria-expanded={open}
        onClick={() => { hapticTap(); setOpen((v) => !v) }}
        style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          padding: '12px 16px', borderRadius: 10,
          background: 'var(--v3-surface-2)',
          border: '1px solid color-mix(in srgb, var(--v3-primary) 30%, transparent)',
          color: 'var(--v3-primary-text)',
          fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
          letterSpacing: 0, cursor: 'pointer',
          WebkitTapHighlightColor: 'transparent'
        }}
      >
        <Plus size={14} aria-hidden="true" />
        {open ? 'Close' : 'Add expense'}
      </motion.button>}

      {canEdit && open && (
        <form
          aria-label="New expense"
          noValidate
          onSubmit={(e) => { e.preventDefault(); void save() }}
          style={{
            display: 'grid', gap: 4, padding: 16, borderRadius: 10,
            background: 'var(--v3-surface)', border: '1px solid var(--v3-border)'
          }}
        >
          <Field ref={descriptionRef} label="Description" required autoFocus value={form.description} placeholder="What was bought" autoComplete="off" error={descriptionError || undefined} onChange={(e) => { setForm({ ...form, description: e.target.value }); setDescriptionError('') }} />
          <Field
            ref={amountRef}
            label="Amount"
            required
            inputMode="decimal"
            value={form.amount}
            placeholder="0.00"
            error={amountError || undefined}
            onChange={(e) => { setForm({ ...form, amount: moneyInput(e.target.value) }); if (amountError) setAmountError('') }}
          />
          <Choices label="Category" options={EXPENSE_CATEGORIES} value={form.category} onChange={(v) => setForm({ ...form, category: v || form.category })} />
          <Field label="Date" type="date" value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} />
          <Button type="submit" variant="secondary" size="lg" block loading={saving}>Save expense</Button>
        </form>
      )}

      {expenses.length === 0 ? (
        <div style={{
          padding: '24px 16px', borderRadius: 10,
          background: 'var(--v3-surface)', border: '1px dashed var(--v3-border-strong)',
          color: 'var(--v3-text-muted)', fontFamily: 'var(--font-body)',
          fontSize: 14, textAlign: 'center', lineHeight: 1.5
        }}>
          {canEdit ? 'No expenses yet. Log materials, fuel and permits as you go so the margin stays real.' : 'No expenses yet.'}
        </div>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <AnimatePresence>
            {expenses.map((e: any) => (
              <motion.li
                key={e.id}
                layout
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 12,
                  padding: '12px 12px', borderRadius: 10,
                  background: 'var(--v3-surface)', border: '1px solid var(--v3-border)'
                }}
              >
                <span aria-hidden="true" style={{
                  flexShrink: 0, width: 32, height: 32, borderRadius: 10,
                  background: 'var(--v3-surface-2)', border: '1px solid var(--v3-border)',
                  color: 'var(--v3-primary-text)',
                  display: 'grid', placeItems: 'center'
                }}>
                  <Receipt size={14} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    color: 'var(--v3-text)'
                  }}>
                    {e.description}
                  </div>
                  <div style={{
                    marginTop: 2,
                    fontFamily: 'var(--font-body)', fontSize: 12,
                    color: 'var(--v3-text-muted)',
                    fontVariantNumeric: 'tabular-nums',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                  }}>
                    {e.category} · {formatDate(e.expense_date) || e.expense_date}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <span style={{
                    fontFamily: 'var(--font-display)', fontSize: 14,
                    color: 'var(--v3-text)',
                    fontVariantNumeric: 'tabular-nums', minWidth: 60, textAlign: 'right'
                  }}>
                    {money(e.amount)}
                  </span>
                  {canEdit && <button
                    type="button"
                    onClick={() => remove(e.id)}
                    aria-label="Delete expense"
                    style={{
                      width: 28, height: 28, borderRadius: 10,
                      border: 'none', background: 'transparent',
                      color: 'var(--v3-text-muted)', cursor: 'pointer',
                      display: 'grid', placeItems: 'center'
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>}
                </div>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}

    </div>
  )
}

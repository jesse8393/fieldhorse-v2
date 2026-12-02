import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ClipboardCheck, CheckCircle2, XCircle, MinusCircle } from 'lucide-react'
import { supabase } from '../../../lib/supabase.ts'
import { Switch } from '@/components/ui/switch'
import { Button, Field } from '../../../components/fh'
import { notifySelf } from '../../../lib/notifications.ts'
import { hapticTap } from '../../../lib/haptics.ts'
import { toastError } from '../../../lib/toast.ts'
import { Eyebrow } from '../../../components/v3'
import { plainError } from '../../../lib/serviceErrors.ts'

const TRADES = [
  'Concrete', 'Framing', 'Roofing', 'Electrical', 'Plumbing',
  'HVAC', 'Insulation', 'Drywall', 'Paint'
]

const RESULT_META: Record<string, any> = {
  pass: { label: 'Pass', color: 'var(--v3-success-text)', soft: 'var(--v3-success-soft)', icon: CheckCircle2 },
  fail: { label: 'Fail', color: 'var(--v3-danger-text)',  soft: 'var(--v3-danger-soft)',  icon: XCircle },
  na:   { label: 'N/A',  color: 'var(--v3-text-muted)',     soft: 'var(--v3-glass-tint)',   icon: MinusCircle }
}

/**
 * Inspections section, fh_inspections grouped by trade. Includes the
 * has_inspections toggle (gates the rest of the UI). Logging an inspection
 * fires a self-notification so the bell stays meaningful pre-server-trigger.
 */
export default function InspectionsSection({ contact, inspections = [], userId, fetchAll, patch }: any) {
  const enabled = !!contact?.has_inspections

  const byTrade = useMemo(() => {
    const map: Record<string, any> = {}
    for (const i of inspections) {
      if (!map[i.trade]) map[i.trade] = []
      map[i.trade].push(i)
    }
    return map
  }, [inspections])

  const [activeTrade, setActiveTrade] = useState<any>(null)
  // Closing a trade's log (Cancel or a save) gives focus back to the
  // trade's tile, which opened it (a11y-4).
  const gridRef = useRef<HTMLDivElement>(null)
  const lastTrade = useRef<string | null>(null)
  useEffect(() => {
    if (!activeTrade && lastTrade.current) {
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-trade="${CSS.escape(lastTrade.current)}"]`)?.focus()
    }
    lastTrade.current = activeTrade
  }, [activeTrade])

  async function logResult(trade: any, result: any, notes: any) {
    // supabase-js returns { error } instead of throwing (network, RLS).
    // On failure keep the form open with the notes, and skip the
    // "Inspection logged" notification, since no record exists.
    const { error } = await supabase.from('fh_inspections').insert({
      user_id: userId,
      contact_id: contact.id,
      trade,
      result,
      data: { notes: notes || '' }
    })
    if (error) {
      toastError("Couldn't log inspection", plainError(error, 'Try again.'))
      return
    }
    notifySelf(userId, {
      kind: 'inspection_logged',
      title: `${trade} · ${RESULT_META[result]?.label || String(result)}`,
      body: contact?.name ? `Inspection logged on ${contact.name}` : 'Inspection logged',
      link: `/jobs/${contact.id}`
    }).catch(() => {})
    setActiveTrade(null)
    fetchAll?.()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 24px 24px' }}>

      {/* Toggle row, controls whether this section is "live" for the job */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: '12px 16px',
        borderRadius: 10,
        background: 'var(--v3-surface)',
        border: '1px solid var(--v3-border)'
      }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
            color: 'var(--v3-text)'
          }}>
            Track inspections
          </div>
          <div style={{
            marginTop: 2, fontFamily: 'var(--font-body)', fontSize: 12,
            color: 'var(--v3-text-muted)', lineHeight: 1.45
          }}>
            Enable for permit tracked trades. Logs persist pass / fail / N/A per inspector visit.
          </div>
        </div>
        <Switch
          checked={enabled}
          onCheckedChange={(v: any) => patch?.({ has_inspections: v })}
          aria-label="Toggle inspections tracking"
        />
      </div>

      {/* Trade grid, only shown when enabled */}
      {enabled ? (
        <>
          <Eyebrow as="div">
            Trades
          </Eyebrow>
          <div ref={gridRef} style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
            gap: 8
          }}>
            {TRADES.map((t) => {
              const list = byTrade[t] || []
              const last = list[0]
              const meta = last ? (RESULT_META[last.result] || RESULT_META.na) : null
              const Icon = meta?.icon || ClipboardCheck
              return (
                <motion.button
                  key={t}
                  type="button"
                  data-trade={t}
                  whileTap={{ scale: 0.97 }}
                  aria-pressed={activeTrade === t}
                  onClick={() => { hapticTap(); setActiveTrade(activeTrade === t ? null : t) }}
                  style={{
                    display: 'flex', flexDirection: 'column', gap: 8,
                    padding: '12px 12px', borderRadius: 10,
                    background: meta ? meta.soft : 'var(--v3-surface)',
                    border: meta
                      ? `1px solid color-mix(in srgb, ${meta.color} 35%, transparent)`
                      : '1px solid var(--v3-border)',
                    textAlign: 'left',
                    color: 'var(--v3-text)',
                    cursor: 'pointer',
                    WebkitTapHighlightColor: 'transparent'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Icon size={14} aria-hidden="true" color={meta?.color || 'var(--v3-text-muted)'} />
                    <span style={{
                      fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
                      letterSpacing: 0
                    }}>
                      {t}
                    </span>
                  </div>
                  <div style={{
                    fontFamily: 'var(--font-body)', fontSize: 12,
                    color: 'var(--v3-text-muted)',
                    fontVariantNumeric: 'tabular-nums'
                  }}>
                    {last
                      ? `${meta.label} · ${list.length} log${list.length === 1 ? '' : 's'}`
                      : 'Not yet'}
                  </div>
                </motion.button>
              )
            })}
          </div>

          {activeTrade && (
            <InspectionLog
              key={activeTrade}
              trade={activeTrade}
              onCancel={() => setActiveTrade(null)}
              onSave={logResult}
            />
          )}
        </>
      ) : (
        <div style={{
          padding: '24px 16px', borderRadius: 10,
          background: 'var(--v3-surface)', border: '1px dashed var(--v3-border-strong)',
          color: 'var(--v3-text-muted)', fontFamily: 'var(--font-body)',
          fontSize: 14, textAlign: 'center', lineHeight: 1.5
        }}>
          Inspection tracking is off for this job. Toggle on above when permits land.
        </div>
      )}
    </div>
  )
}

/**
 * InspectionLog, pass, fail or N/A and notes, a form in place under the
 * trade grid (D57): no drawer. Keyed by trade, so picking another trade
 * starts clean.
 */
function InspectionLog({ trade, onCancel, onSave }: { trade: string; onCancel: () => void; onSave: (trade: string, result: string, notes: string) => void | Promise<void> }) {
  const [result, setResult] = useState('pass')
  const [notes, setNotes] = useState('')
  // A second Save while the first is still out logged the result twice.
  // The ref is read at once; the state shows Save as working.
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  // The log takes focus as it opens, on the chosen result (a11y-4).
  const resultRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { resultRef.current?.focus() }, [])

  async function save() {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try { await onSave(trade, result, notes) } finally { savingRef.current = false; setSaving(false) }
  }

  return (
    <form
      aria-label={`Log ${trade}`}
      onSubmit={(e) => { e.preventDefault(); void save() }}
      style={{
        display: 'flex', flexDirection: 'column', gap: 12,
        padding: 16, borderRadius: 10,
        background: 'var(--v3-surface)', border: '1px solid var(--v3-border)'
      }}
    >
      <div>
        <Eyebrow as="div" tone="gold">
          <ClipboardCheck size={12} />
          Inspection
        </Eyebrow>
        <h3 style={{ margin: '6px 0 0', fontSize: 20, lineHeight: 1.1, letterSpacing: 0, fontWeight: 600, color: 'var(--v3-text)' }}>
          Log {trade}
        </h3>
        <p style={{ margin: '6px 0 0', fontFamily: 'var(--font-body)', fontSize: 14, color: 'var(--v3-text-muted)', lineHeight: 1.45 }}>
          The result and any notes from the inspector.
        </p>
      </div>

      <div role="radiogroup" aria-label="Result" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
        {['pass', 'fail', 'na'].map((r) => {
          const on = result === r
          const meta = RESULT_META[r]
          return (
            <button
              key={r}
              ref={on ? resultRef : undefined}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => { hapticTap(); setResult(r) }}
              style={{
                padding: '12px 8px', borderRadius: 10,
                border: on
                  ? `1px solid color-mix(in srgb, ${meta.color} 50%, transparent)`
                  : '1px solid var(--v3-border)',
                background: on ? meta.soft : 'var(--v3-surface)',
                color: on ? meta.color : 'var(--v3-text)',
                fontFamily: 'var(--font-body)',
                fontSize: 12, fontWeight: 700, letterSpacing: 0,
                cursor: 'pointer'
              }}
            >
              {meta.label}
            </button>
          )
        })}
      </div>

      <Field
        label="Notes"
        multiline
        rows={3}
        value={notes}
        placeholder="Corrections needed, next inspection date, inspector name"
        onChange={(e) => setNotes(e.target.value)}
      />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <Button type="button" variant="quiet" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="secondary" loading={saving}>Save</Button>
      </div>
    </form>
  )
}

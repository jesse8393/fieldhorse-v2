// src/components/documents/PaymentHistoryBlock.tsx
//
// Reverse-chronological list of payments applied to a job. Surfaces
// on the invoice template under "Payment history" so the customer can
// see exactly what they've already paid, when, and via what method.
//
// Empty state suppressed by the parent, render the block only when
// payments.length > 0.

import { DOC_COLORS, typeStyle } from './tokens.ts'
import { money, shortDate } from './format.ts'

function methodLabel(m: string | null | undefined) {
  if (!m) return 'Payment'
  const lower = String(m).toLowerCase()
  if (lower === 'ach') return 'ACH'
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

// Pretty label for the payment kind tag (migration 022). 'other' and
// undefined render no tag, keeps a clean row for the common cash-job
// case where every payment is just "a payment".
function kindBadge(k: string | null | undefined) {
  if (!k || k === 'other') return null
  const map: Record<string, { label: string; tone: string }> = {
    deposit:   { label: 'DEPOSIT',   tone: DOC_COLORS.gold },
    progress:  { label: 'PROGRESS',  tone: DOC_COLORS.gold },
    final:     { label: 'FINAL',     tone: DOC_COLORS.signalGreen },
    retainage: { label: 'RETAINAGE', tone: DOC_COLORS.slate }
  }
  return map[k] || null
}

export default function PaymentHistoryBlock({ payments = [] }: { payments?: any[] }) {
  if (!payments?.length) return null

  return (
    <ul
      style={{
        listStyle: 'none',
        padding: 0,
        margin: 0,
        display: 'flex',
        flexDirection: 'column',
        border: `1px solid ${DOC_COLORS.rule}`,
        borderRadius: 10,
        overflow: 'hidden'
      }}
    >
      {payments.map((p, i) => (
        <li
          key={p.id || i}
          className="fh-doc-ledger-row"
          style={{
            display: 'grid',
            gridTemplateColumns: '110px 1fr auto',
            gap: 16,
            alignItems: 'center',
            padding: '12px 16px',
            borderTop: i > 0 ? `1px solid ${DOC_COLORS.rule}` : 'none',
            background: DOC_COLORS.paper
          }}
        >
          <div
            style={{
              ...typeStyle('stamp'),
              color: DOC_COLORS.inkMuted,
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            {shortDate(p.paid_on || p.created_at)}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ ...typeStyle('bodyBold'), color: DOC_COLORS.ink, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>{methodLabel(p.method)}</span>
              {p.reference && (
                <span
                  style={{
                    ...typeStyle('sub'),
                    color: DOC_COLORS.inkMuted,
                    fontWeight: 400
                  }}
                >
                  · {p.reference}
                </span>
              )}
              {kindBadge(p.kind) && (
                <span
                  style={{
                    display: 'inline-flex',
                    padding: '4px 8px',
                    borderRadius: 10,
                    background: `color-mix(in srgb, ${kindBadge(p.kind)?.tone} 14%, transparent)`,
                    border: `1px solid color-mix(in srgb, ${kindBadge(p.kind)?.tone} 35%, transparent)`,
                    color: kindBadge(p.kind)?.tone,
                    fontFamily: 'var(--font-body)',
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: 0
                  }}
                >
                  {kindBadge(p.kind)?.label}
                </span>
              )}
            </div>
            {p.note && (
              <div style={{ ...typeStyle('sub'), color: DOC_COLORS.inkMuted, marginTop: 2 }}>
                {p.note}
              </div>
            )}
          </div>
          <div
            style={{
              ...typeStyle('stamp'),
              color: DOC_COLORS.signalGreen,
              whiteSpace: 'nowrap',
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            {money(Number(p.amount || 0), { cents: true })}
          </div>
        </li>
      ))}
    </ul>
  )
}

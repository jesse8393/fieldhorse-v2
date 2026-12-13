// SnowSubsBuild, desktop /subs in the Build direction.
//
// Drop-in for SnowSubs at >=900px. Treats subs/vendors as a
// controlled labor network, not a directory.

import {
  Bell,
  ChevronRight,
  Search,
  Plus,
  Hammer,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { countNoun, money, moneyCents } from '../../lib/format.ts'
import { renewals, type InsuranceRow } from '../../lib/subInsurance.ts'
import InsuranceReview from '../InsuranceReview.tsx'
import MiniMetric from '../MiniMetric.tsx'
import DataErrorState from '../DataErrorState.tsx'
import { Button, EmptyState } from '../fh'

type Sub = InsuranceRow & {
  trades?: string[] | null
  totalRate?: number
  jobsCount?: number
  lastWorked?: Date | null
  status?: string | null
  rating?: number | null
}

type Props = {
  filtered: Sub[]
  insuranceState: 'unavailable' | 'loading' | 'ready'
  retryInsurance: () => void
  /** How many subs there are before the search and trade filter. */
  total: number
  loading: boolean
  /** The read failed with nothing saved: the shared error, not an empty network. */
  failed?: boolean
  onRetry?: () => void
  q: string
  setQ: (s: string) => void
  tradeFilter: string
  setTradeFilter: (s: string) => void
  allTrades: string[]
  screenStats: { totalBilled: number; activeRecent: number }
  onAddSub: () => void
  onOpenSub: (key: string) => void
}

function relDate(d: Date | null | undefined) {
  if (!d) return '\u2003'
  const t = d.getTime()
  if (!Number.isFinite(t)) return '\u2003'
  const diff = Date.now() - t
  if (diff < 86_400_000) return 'today'
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / (7 * 86_400_000))}w ago`
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export default function SnowSubsBuild(props: Props) {
  const navigate = useNavigate()
  const {
    filtered, total, loading, failed = false, onRetry, q, setQ, tradeFilter, setTradeFilter, allTrades, screenStats,
    onAddSub, onOpenSub,
  } = props

  const insuranceExpiring = renewals(filtered).length
  const unknown = props.insuranceState === 'loading' ? 'Loading' :
    props.insuranceState === 'unavailable' ? 'Unavailable' : 'No date'
  const tracked = filtered.filter(sub => sub.insurance).length
  // Trade coverage, count of distinct trades present in the filtered list.
  // s.trades upstream may be a Set, array, plain object, or a single
  // string depending on the bundle shape; normalize before iterating.
  const tradeCoverage = (() => {
    const set = new Set<string>()
    for (const s of filtered) for (const t of normalizeTrades(s.trades)) set.add(t)
    return set.size
  })()

  return (
    <div className="fh-build-page" data-build-screen="SnowSubsBuild">
      <header className="fh-build-topbar">
        <div className="fh-build-search" role="search">
          <Search size={14} />
          <input
            className="fh-build-search__input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search vendors, trades, phone..."
            aria-label="Search vendors and trades"
            autoComplete="off"
          />
        </div>
        <div className="fh-build-topbar__meta">
          <span>{filtered.length.toLocaleString()} {countNoun(filtered.length, 'vendor')} in network</span>
          <span className="fh-build-vline" />
          <span style={{ opacity: 0.6 }}>{screenStats.activeRecent} active in 30d</span>
        </div>
        <button className="fh-build-icon-btn" type="button" onClick={() => navigate('/activity')} aria-label="Open activity" title="Activity"><Bell size={16} /></button>
        <button className="fh-build-new-btn" type="button" onClick={onAddSub}>
          <Plus size={15} /> Add vendor
        </button>
      </header>

      <div className="fh-build-main">
        <section className="fh-build-hero-row fh-build-hero-row--page">
          <div>
            <div className="fh-build-good">Office</div>
            <h1 className="fh-build-title">Subs</h1>
          </div>

          <div className="fh-build-focus">
            <div className="fh-build-eyebrow">Coverage</div>
            <select
              className="fh-build-select"
              value={tradeFilter}
              onChange={(e) => setTradeFilter(e.target.value)}
              aria-label="Filter vendors by trade"
            >
              <option value="">All trades</option>
              {allTrades.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <p>
              {tradeCoverage} {tradeCoverage === 1 ? 'trade' : 'trades'} covered ·
              {' '}{screenStats.activeRecent} worked in 30d
            </p>
          </div>

          <div className="fh-build-mini-grid">
            <MiniMetric label="Active vendors" value={String(screenStats.activeRecent)} accent />
            <MiniMetric
              label={tracked ? 'Insurance review' : 'Insurance'}
              value={tracked ? String(insuranceExpiring) : unknown}
              tone={insuranceExpiring > 0 ? 'warn' : undefined}
            />
            <MiniMetric label="Total billed" value={money(screenStats.totalBilled)} />
            <MiniMetric label="Trade coverage" value={String(tradeCoverage)} />
          </div>
        </section>

        {!failed && !loading && total > 0 && (
          <InsuranceReview rows={filtered} onRetry={props.insuranceState === 'unavailable' ? props.retryInsurance : undefined} />
        )}

        <section className="fh-build-content-grid fh-build-content-grid--subs">
          <section className="fh-build-card fh-build-table fh-build-subs-table">
            <header className="fh-build-card-head">
              <div className="fh-build-eyebrow">Vendor network {filtered.length.toLocaleString()}</div>
              <button type="button" onClick={onAddSub}>Add vendor</button>
            </header>

            <div className="fh-build-table__head is-subs">
              <span>Vendor</span>
              <span>Trade</span>
              <span>Active jobs</span>
              <span>Insurance</span>
              <span>Last used</span>
              <span>Billed</span>
              <span />
            </div>

            {loading && (
              <div className="fh-build-table__empty">Loading vendor network...</div>
            )}
            {failed && <DataErrorState title="Couldn't load your subs" onRetry={onRetry} />}
            {/* No subs at all is not a filter result: say what goes here. */}
            {!loading && !failed && total === 0 && (
              <EmptyState
                icon={Hammer}
                title="No subs yet."
                sub="A sub is a crew or vendor you hire for part of a job. Add one once and pick them on any job."
                action={<Button variant="primary" size="md" onClick={onAddSub}>Add your first sub</Button>}
              />
            )}
            {!loading && total > 0 && filtered.length === 0 && (
              <div className="fh-build-table__empty">No vendors match this view. <button type="button" className="fh-build-inline-link" onClick={onAddSub}>Add vendor</button>.</div>
            )}
            {!loading && filtered.slice(0, 60).map((s: any) => {
              const ins = s.insurance ?? { label: unknown, tone: 'neutral' }
              const allTradesForRow = normalizeTrades(s.trades)
              const trades = allTradesForRow.slice(0, 2)
              const extra = allTradesForRow.length - trades.length
              return (
                <button
                  key={s.key}
                  type="button"
                  className="fh-build-table__row is-subs"
                  onClick={() => onOpenSub(s.key)}
                >
                  <strong className="fh-build-truncate" title={s.name || 'Unnamed'}>{s.name || 'Unnamed'}</strong>
                  <span className="fh-build-trade-chips">
                    {trades.length === 0 ? (
                      <span className="fh-build-rel">{' '}</span>
                    ) : trades.map((t: string) => (
                      <span key={t} className="fh-build-chip">{t}</span>
                    ))}
                    {extra > 0 && <span className="fh-build-chip is-muted">+{extra}</span>}
                  </span>
                  <span className="fh-build-num">{s.jobsCount || 0}</span>
                  <span className={`fh-build-dot is-${ins.tone}`} title={ins.date}>{ins.label}</span>
                  <span className="fh-build-rel">{relDate(s.lastWorked)}</span>
                  <span className="fh-build-num">{moneyCents(s.totalRate || 0)}</span>
                  <ChevronRight size={13} />
                </button>
              )
            })}

            {!loading && filtered.length > 60 && (
              <div className="fh-build-table__more">
                Showing first 60 of {filtered.length.toLocaleString()}.
              </div>
            )}
          </section>

          <aside className="fh-build-rail fh-build-rail--page">
            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Active vendors</div>
              <strong>{screenStats.activeRecent}</strong>
              <span>worked in last 30d</span>
            </section>

            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Total billed</div>
              <strong>{money(screenStats.totalBilled)}</strong>
              <span>across the vendor network</span>
            </section>

            {tracked > 0 && (
              <section className="fh-build-rail-card">
                <div className="fh-build-eyebrow">Insurance dates</div>
                <strong>{tracked} of {filtered.length}</strong>
                <span>Vendors with dates on file</span>
              </section>
            )}

            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Trade coverage</div>
              <strong>{tradeCoverage}</strong>
              <span>distinct trades in network</span>
            </section>
          </aside>
        </section>
      </div>
    </div>
  )
}

// normalizeTrades, Subs.tsx aggregates each sub's trades into a Set
// (`new Set()`), so passing the grouped object straight into a
// component that expects an array crashes on .slice / .map. Bundles
// from older snapshots can also expose trades as a single string or
// a plain object map, so the helper covers all four shapes.
function normalizeTrades(input: any): string[] {
  if (Array.isArray(input)) return input.filter(Boolean)
  if (input instanceof Set) return Array.from(input).filter(Boolean)
  if (typeof input === 'string') return input ? [input] : []
  if (input && typeof input === 'object') return Object.values(input).filter(Boolean) as string[]
  return []
}

// The Jobs list from 744 px wide (craft-wide-2): one dense table with the
// columns Customer, Job, Address, Next visit, Status and Amount, a row a
// record, 46 px tall. Each heading sorts the table (first press A to Z,
// soonest or biggest first, the second the other way, the third back to
// the list's own order), as the Customers table does.
//
// Each row is one link (craft-wide-10): the customer's name is a router
// Link whose box stretches over the whole row, so a click anywhere opens
// the record, and Command click, a middle click, Open in new tab and Copy
// link address work as on any link. The row's own controls (the job's
// More link, Reopen) sit above it.
//
// A screen reader meets a table: a header row whose column headers say
// how they sort (aria-sort), then a row per record whose cells read in
// order. An empty cell says so to a screen reader and holds nothing to
// the eye.

import { memo, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpDown, MoreHorizontal, RotateCcw } from 'lucide-react'
import { Chip } from '../../components/fh'
import { cx } from '../../components/fh/cx.ts'
import { moneyCents } from '../../lib/format.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { reopenQuestion } from '../../lib/pipeline.ts'
import { JOBS_COLUMNS, type JobsColumn, type JobsTableRow, type JobsTableSort } from '../../lib/jobsTable.ts'

export type JobsTableProps = {
  rows: JobsTableRow[]
  sort: JobsTableSort
  onSort: (column: JobsColumn) => void
  /** Owner, admin and manager. Without it there is no Amount column. */
  showMoney: boolean
  /** Roles that may move a job's stage get Reopen on a done or lost job. */
  canReopen: boolean
  busyId: string | null
  onReopen?: (id: string) => void
  /** The pointer is over a job's row: its page may be read ahead. */
  onHover?: (id: string) => void
}

function SortMark({ dir }: { dir: false | 'asc' | 'desc' }) {
  if (dir === 'asc') return <ArrowUp size={12} aria-hidden="true" />
  if (dir === 'desc') return <ArrowDown size={12} aria-hidden="true" />
  return <ArrowUpDown size={12} aria-hidden="true" className="fhjt-sort__hint" />
}

export default function JobsTable({ rows, sort, onSort, showMoney, canReopen, busyId, onReopen, onHover }: JobsTableProps) {
  const columns = showMoney ? JOBS_COLUMNS : JOBS_COLUMNS.filter((c) => c.id !== 'amount')
  return (
    <div role="table" aria-label="Jobs" className={cx('fhjt', !showMoney && 'fhjt--nomoney')}>
      <div role="rowgroup" className="fhjt-head">
        <div role="row" className="fhjt-row fhjt-row--head">
          {columns.map((c) => {
            const dir = sort?.column === c.id ? (sort.desc ? 'desc' : 'asc') : false
            return (
              <div
                key={c.id}
                role="columnheader"
                data-col={c.id}
                className="fhjt-cell"
                aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined}
              >
                <button type="button" className={cx('fhjt-sort', dir && 'is-sorted')} onClick={() => onSort(c.id)}>
                  <span>{c.label}</span>
                  <SortMark dir={dir} />
                </button>
              </div>
            )
          })}
          <div role="columnheader" data-col="actions" className="fhjt-cell">
            <span className="fhc-vh">Actions</span>
          </div>
        </div>
      </div>
      <div role="rowgroup">
        {rows.map((row) => (
          <JobsTableLine
            key={row.to}
            row={row}
            showMoney={showMoney}
            canReopen={canReopen}
            busy={busyId === row.id}
            onReopen={onReopen}
            onHover={onHover}
          />
        ))}
      </div>
    </div>
  )
}

type LineProps = {
  row: JobsTableRow
  showMoney: boolean
  canReopen: boolean
  busy: boolean
  onReopen?: (id: string) => void
  onHover?: (id: string) => void
}

const isJob = (row: JobsTableRow) => row.group === 'jobs' || row.group === 'done' || row.group === 'lost'

const JobsTableLine = memo(function JobsTableLine({ row, showMoney, canReopen, busy, onReopen, onHover }: LineProps) {
  // Reopen asks first (D57): the first press arms "Tap again to reopen",
  // the second moves the job, and leaving it alone puts it back.
  const reopenTap = useSecondTap()
  const againRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (reopenTap.armed) againRef.current?.focus()
  }, [reopenTap.armed])
  const terminal = row.group === 'done' || row.group === 'lost'
  const none = (words: string) => <span className="fhc-vh">{words}</span>

  return (
    <div
      role="row"
      className={cx('fhjt-row', row.group === 'lost' && 'is-lost')}
      onMouseEnter={isJob(row) && onHover ? () => onHover(row.id) : undefined}
    >
      <div role="cell" data-col="customer" className="fhjt-cell">
        <Link to={row.to} className="fhjt-link" title={row.customer}>{row.customer}</Link>
      </div>
      <div role="cell" data-col="job" className="fhjt-cell" title={row.job || undefined}>{row.job || none('No job title')}</div>
      <div role="cell" data-col="address" className="fhjt-cell" title={row.address || undefined}>{row.address || none('No address')}</div>
      <div role="cell" data-col="visit" className="fhjt-cell">{row.visit?.label || none('No visit')}</div>
      <div role="cell" data-col="status" className="fhjt-cell">
        {reopenTap.armed
          ? <span className="fhjt-ask">{reopenQuestion({ stage: row.group === 'lost' ? 'lost' : 'closed' }).body}</span>
          : <Chip label={row.status.label} tone={row.status.tone} />}
      </div>
      {showMoney && (
        <div role="cell" data-col="amount" className="fhjt-cell">{row.amount != null ? moneyCents(row.amount) : none('No amount')}</div>
      )}
      <div role="cell" data-col="actions" className="fhjt-cell">
        {isJob(row) && !terminal && (
          <Link
            to={`/jobs/${encodeURIComponent(row.id)}/more`}
            className="fhjt-more"
            aria-label={`Actions for ${row.customer}`}
          >
            <MoreHorizontal size={18} aria-hidden="true" />
          </Link>
        )}
        {terminal && canReopen && onReopen && (
          // One button: Reopen at rest, "Tap again to reopen" once armed,
          // when it grows over the amount beside it.
          <button
            ref={againRef}
            type="button"
            className={cx('fhjt-reopen', reopenTap.armed && 'is-armed')}
            aria-label={reopenTap.armed ? undefined : 'Reopen'}
            title={reopenTap.armed ? undefined : 'Reopen'}
            onClick={() => reopenTap.tap(() => onReopen(row.id))}
            disabled={busy}
          >
            {reopenTap.armed ? 'Tap again to reopen' : <RotateCcw size={16} aria-hidden="true" />}
          </button>
        )}
      </div>
    </div>
  )
})

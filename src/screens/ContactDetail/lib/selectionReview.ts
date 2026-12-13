import { parseDateOnly, todayYmd } from '../../../lib/dates.ts'

type Choice = { status: string; due_at: string | null }

export function choiceDate(value: string | null) {
  return parseDateOnly(value)?.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) || ''
}

// fh_selections.due_at is a date, so it remains current all day locally.
export function selectionOverdue(row: Choice, today = todayYmd()) {
  return !!row.due_at && row.due_at < today && row.status !== 'approved' && row.status !== 'installed'
}

export function selectionReview(rows: Choice[], today = todayYmd()) {
  let approved = 0, waiting = 0, drafts = 0, changed = 0, overdue = 0
  for (const row of rows) {
    if (row.status === 'approved' || row.status === 'installed') approved++
    if (row.status === 'draft') drafts++
    if (row.status === 'changed') changed++
    if (row.status === 'sent' || row.status === 'reviewed') waiting++
    if (selectionOverdue(row, today)) overdue++
  }
  const summary = [
    overdue && overdue + ' overdue',
    waiting && waiting + (waiting === 1 ? ' awaiting a customer decision' : ' awaiting customer decisions'),
    drafts && drafts + (drafts === 1 ? ' draft' : ' drafts'),
    changed && changed + ' changed'
  ].filter(Boolean).join(' · ')
  return { approved, summary, overdue }
}

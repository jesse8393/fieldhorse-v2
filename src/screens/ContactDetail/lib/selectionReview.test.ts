import { expect, it } from 'vitest'
import { choiceDate, selectionOverdue, selectionReview } from './selectionReview.ts'

it('gives a customer through the whole local deadline day', () => {
  const row = { status: 'sent', due_at: '2026-10-06' }
  expect(choiceDate(row.due_at)).toBe(new Date(2026, 9, 6).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))
  expect(selectionOverdue(row, '2026-10-06')).toBe(false)
  expect(selectionOverdue(row, '2026-10-07')).toBe(true)
})

it('counts pending customer decisions separately from unsent and changed picks', () => {
  const choices = ['sent', 'draft', 'reviewed', 'changed', 'approved', 'installed']
  const rows = choices.map(status => ({ status, due_at: '2026-10-06' }))
  const review = selectionReview(rows, '2026-10-07')
  expect(review.approved).toBe(2)
  expect(review.overdue).toBe(4)
  expect(review.summary).toContain('2 awaiting customer decisions · 1 draft · 1 changed')
  expect(selectionReview(rows.slice(-2), '2026-10-07').summary).toBe('')
})

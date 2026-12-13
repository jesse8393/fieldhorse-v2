import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import CompletionReview from './CompletionReview.tsx'

const saved = {
  closed_at: '2026-10-07', warranty_months: 12, warranty_start_date: '2026-10-06',
  signoff_method: 'verbal', signoff_name: null, final_amount: 4600.5,
  paid_at_close: 2000, final_photo_count: 4, notes: 'Keys returned.'
}

it('reviews the stored snapshot and separates job links from the certificate', () => {
  const html = renderToStaticMarkup(<MemoryRouter>
    <CompletionReview home="/jobs/example" saved={saved} methods={[{ id: 'verbal', label: 'Verbal' }]} />
  </MemoryRouter>)
  expect(html).toContain('Not recorded')
  expect(html).not.toContain('Verbal')
  expect(html).toContain('12 months from')
  expect(html).toContain('Keys returned.')
  expect(html).toContain('$4,600.50')
  expect(html).toContain('$2,000.00')
  expect(html).toContain('4 photos at close')
  for (const tab of ['files', 'documents', 'selections']) expect(html).toContain('/jobs/example?tab=' + tab)
})

it('before closeout, links only to internal records without promising a certificate', () => {
  const html = renderToStaticMarkup(<MemoryRouter>
    <CompletionReview home="/jobs/work" saved={null} methods={[]} />
  </MemoryRouter>)
  expect(html).toContain('/jobs/work?tab=selections')
  expect(html).not.toContain('No express warranty')
  expect(html).not.toContain('Paid at close')
})

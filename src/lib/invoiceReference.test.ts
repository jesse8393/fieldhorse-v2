// formats-1: the app names an invoice by the number the PDF and the
// customer link print (PCC-2D3E-01), so a customer who calls about that
// number can be found.
import { describe, expect, it } from 'vitest'
import { invoiceNumberMatches, invoiceNumberQuery, invoiceReference } from './invoiceReference.ts'
import { invoiceNumberFromSequence } from '../components/documents/numbers.ts'

const JOB = '1c8d2e3f-4051-4b6c-9d7e-8f9a0b1c2d3e'

describe('invoiceReference', () => {
  it('is the document number the PDF and the customer link print', () => {
    const inv = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', sequence_number: 1, contact_id: JOB, client_id: 'cl-h' }
    expect(invoiceReference(inv, 'Parker Construction Company')).toBe('PCC-2D3E-01')
    expect(invoiceReference(inv, 'Parker Construction Company')).toBe(invoiceNumberFromSequence('Parker Construction Company', 1, JOB))
  })

  it('numbers an invoice billed to the client from the client, as the PDF does', () => {
    const inv = { id: 'inv-d', sequence_number: 2, contact_id: null, client_id: 'client-0009' }
    expect(invoiceReference(inv, 'Parker Concrete & Construction')).toBe('PCC-0009-02')
  })

  it('keeps a stored document number', () => {
    expect(invoiceReference({ id: 'x', sequence_number: 3, doc_number: ' A-100 ', contact_id: JOB }, 'Parker Construction Company')).toBe('A-100')
  })

  // Two invoices on one job with no sequence yet still read apart, so a
  // duplicate check can tell them from each other.
  it('tells two unsequenced invoices on one job apart', () => {
    const a = invoiceReference({ id: 'aaaaaaaa-0001', contact_id: JOB, issued_at: '2026-11-10T12:00:00Z' }, 'Parker Construction Company')
    const b = invoiceReference({ id: 'bbbbbbbb-0002', contact_id: JOB, issued_at: '2026-11-10T12:00:00Z' }, 'Parker Construction Company')
    expect(a).not.toBe(b)
    expect(a).toMatch(/^PCC-/)
  })
})

// nav-copy-13: a customer reads out part of a number, or reads it with
// spaces, and the invoice is still found.
describe('invoiceNumberQuery', () => {
  it('reads the sequence from a whole or a partial number', () => {
    for (const typed of ['RCC-TTLE-02', 'rcc-ttle-02', 'TTLE-02', 'RCC TTLE 02', 'RCCTTLE02', 'ttle 2']) {
      const query = invoiceNumberQuery(typed)
      expect(query?.sequences).toContain(2)
      expect(invoiceNumberMatches('RCC-TTLE-02', query!.needle)).toBe(typed !== 'ttle 2')
    }
  })

  it('tries the last one, two and three digits when the job tag ends in digits', () => {
    expect(invoiceNumberQuery('PCC-2D31-01')?.sequences).toEqual([1, 101])
    expect(invoiceNumberMatches('PCC-2D31-01', invoiceNumberQuery('2D31 01')!.needle)).toBe(true)
  })

  it('leaves a name, a bare number or an address alone', () => {
    expect(invoiceNumberQuery('Kessler')).toBeNull()
    expect(invoiceNumberQuery('1042')).toBeNull()
    expect(invoiceNumberQuery('02')).toBeNull()
    expect(invoiceNumberQuery('412 Burkitt Station Rd')).toBeNull()
    expect(invoiceNumberQuery('Smith, John 2')).toBeNull()
    expect(invoiceNumberQuery('Slab-00')).toBeNull()
  })

  it('does not match a reference that lacks the typed characters', () => {
    expect(invoiceNumberMatches('RCC-TTLE-02', 'TTLE03')).toBe(false)
    expect(invoiceNumberMatches('RCC-TTLE-02', '')).toBe(false)
  })
})

// The customer's PDFs say customer, never client (docs/design/naming.md):
// the signature line on every quote template, the Bill to name and the file
// name when the customer has no name on file.
import { describe, expect, it, vi } from 'vitest'
import { generateInvoice, generateQuote, generateStatement } from './pdf.js'
import { invoicePdfInput } from './invoices.ts'

vi.mock('./pdfLogo.ts', () => ({ loadLogoForPdf: async () => null, loadImageForPdf: async () => null }))

const OLD = /\bclients?\b/i
const company = { name: 'Parker Construction Co.', address: '100 Main St, Murfreesboro TN', phone: '(615) 555-0100', email: 'office@parker.example.test' }
const contact = { id: '6f1c9b1e-0000-4000-8000-000000000002', name: 'Rosa Delgado', address: '41 Mill Creek Rd, Smyrna TN', email: 'rosa@example.test', job_title: 'Back patio slab' }
const items = [{ description: 'Patio slab', section: 'Concrete', qty: 1, rate: 4800, amount: 4800 }]

// Every word jsPDF drew, page by page.
function pdfText(doc: any): string {
  const pages = doc.internal.pages as string[][]
  const words: string[] = []
  for (let page = 1; page < pages.length; page++) {
    for (const op of pages[page]) {
      if (typeof op !== 'string' || !op.startsWith('BT')) continue
      for (const m of op.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)) words.push(m[1].replace(/\\([\\()])/g, '$1'))
    }
  }
  return words.join(' ')
}

describe('customer PDFs say customer', () => {
  it('every quote template signs for the customer', async () => {
    for (const template of ['classic', 'slate', 'mint', 'editorial']) {
      const r: any = await generateQuote({ company: { ...company, estimate_template: template }, contact, items, quoteId: contact.id } as any)
      const text = pdfText(r.doc)
      // Classic labels the line CUSTOMER, the themed templates CUSTOMER SIGNATURE.
      expect(text, template).toMatch(template === 'classic' ? /\bCUSTOMER Date\b/ : /\bCUSTOMER SIGNATURE\b/)
      expect(text, template).not.toMatch(OLD)
    }
  })

  it('a quote for a customer with no name is named for the customer', async () => {
    for (const template of ['classic', 'slate']) {
      const r: any = await generateQuote({ company: { ...company, estimate_template: template }, contact: { ...contact, name: '' }, items, quoteId: contact.id } as any)
      expect(r.filename).toMatch(/_customer\.pdf$/)
      expect(pdfText(r.doc)).not.toMatch(OLD)
    }
  })

  it('an invoice for a customer with no name says Customer on the page and in the file name', async () => {
    const input = invoicePdfInput({
      invoice: { id: 'inv-1', title: 'Gravel drive', amount: 1200, status: 'sent', sequence_number: 3, issued_at: '2026-11-20', due_at: '2026-12-04', contact_id: null, client_id: 'cl-1' } as any,
      contact: null,
      client: { id: 'cl-1', name: null, address: '9 Fox Run, Smyrna TN' } as any,
      company
    })
    expect(input.contact.name).toBe('Customer')
    const r: any = await generateInvoice(input as any)
    expect(r.filename).toMatch(/_Customer\.pdf$/)
    expect(pdfText(r.doc)).not.toMatch(OLD)
    const bare: any = await generateInvoice({ company, contact: {}, lineItems: [{ description: 'Gravel', qty: 1, rate: 1200, amount: 1200 }], invoiceId: 'inv-2' } as any)
    expect(bare.filename).toMatch(/_customer\.pdf$/)
  })

  it('a statement for a customer with no name says Customer on the page and in the file name', async () => {
    const r: any = await generateStatement({ company, client: { id: 'cl-2' }, lines: [{ property: 'Mill Creek', contract: 4800, paid: 1000, balance: 3800 }] } as any)
    const text = pdfText(r.doc)
    expect(text).toContain('Customer')
    expect(text).not.toMatch(OLD)
    expect(r.filename).toMatch(/_Customer\.pdf$/)
  })
})

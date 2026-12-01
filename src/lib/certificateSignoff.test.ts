import { describe, it, expect } from 'vitest'
import { generateCertificate } from './pdf.js'

// flows-ops-24: a job closed without a customer sign off gets a
// certificate that says so, instead of naming the customer as signer.

function pdfText(result: any): string[] {
  return [...String(result.doc.output()).matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)].map((m: any) => m[1])
}

const company = { name: 'Red Clay Concrete and Roofing', phone: '918-555-0142', email: 'office@redclayexample.com' }
const contact = { id: 'c-tuttle', name: 'Graham and Lena Tuttle', job_title: 'Stamped patio and front walk', amount: 12900 }
const base = { final_amount: 12900, paid_at_close: 3870, closed_at: '2026-12-01T12:30:00Z', signoff_at: '2026-12-01T12:30:00Z', warranty_months: 12, warranty_start_date: '2026-12-01' }

describe('the completion certificate', () => {
  it('names no signer when nobody signed off', async () => {
    const text = pdfText(await generateCertificate({ company, contact, closeout: { ...base, signoff_method: 'verbal', signoff_name: null } } as any))
    expect(text).toContain('Not recorded')
    expect(text.join(' ')).not.toMatch(/Verbal confirmation/)
    // The customer still heads the certificate; nobody is named as signer.
    expect(text.join(' ')).not.toMatch(/signed by/i)
  })

  it('names the signer and the method when they did', async () => {
    const text = pdfText(await generateCertificate({ company, contact, closeout: { ...base, signoff_method: 'verbal', signoff_name: 'Lena Tuttle' } } as any))
    expect(text).toContain('Lena Tuttle')
    expect(text).toContain('Verbal confirmation')
    expect(text.join(' ')).toMatch(/signed by/i)
  })
})

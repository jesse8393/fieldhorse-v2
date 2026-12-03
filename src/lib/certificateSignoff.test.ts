import { describe, it, expect } from 'vitest'
import { generateCertificate } from './pdf.js'
import { keptWithoutName, signoffOnRecord } from './closeoutSignoff.ts'

// flows-ops-24: a job closed without a customer sign off gets a
// certificate that says so, instead of naming the customer as signer.

function pdfText(result: any): string[] {
  return [...String(result.doc.output()).matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)].map((m: any) => m[1])
}

const company = { name: 'Red Clay Concrete and Roofing', phone: '918-555-0142', email: 'office@redclayexample.com' }
const contact = { id: 'c-tuttle', name: 'Graham and Lena Tuttle', job_title: 'Stamped patio and front walk', amount: 12900 }
const base = { final_amount: 12900, paid_at_close: 3870, closed_at: '2026-12-01T12:30:00Z', signoff_at: '2026-12-01T12:30:00Z', warranty_months: 12, warranty_start_date: '2026-12-01' }

describe('the sign off a closeout on file records', () => {
  it('reads only Verbal with no name as no sign off', () => {
    expect(signoffOnRecord({ signoff_method: 'verbal', signoff_name: null })).toEqual({ method: '', name: '' })
    expect(signoffOnRecord({ signoff_method: 'verbal', signoff_name: '   ' })).toEqual({ method: '', name: '' })
    expect(signoffOnRecord({ signoff_method: null, signoff_name: null })).toEqual({ method: '', name: '' })
    expect(signoffOnRecord(null)).toEqual({ method: '', name: '' })
  })

  it('keeps any other method, with or without a name', () => {
    for (const method of ['in_person', 'text', 'email', 'signature_typed']) {
      expect(signoffOnRecord({ signoff_method: method, signoff_name: null }), method).toEqual({ method, name: '' })
      expect(signoffOnRecord({ signoff_method: method, signoff_name: ' Lena Tuttle ' }), method).toEqual({ method, name: 'Lena Tuttle' })
    }
    expect(signoffOnRecord({ signoff_method: 'verbal', signoff_name: 'Lena Tuttle' })).toEqual({ method: 'verbal', name: 'Lena Tuttle' })
  })

  // Mark complete neither asks for a name nor suggests the customer's while
  // the form still holds a method on file that was saved with no name.
  it('knows when the form still holds a method on file saved with no name', () => {
    const inPerson = { signoff_method: 'in_person', signoff_name: null }
    expect(keptWithoutName(inPerson, 'in_person', '')).toBe(true)
    expect(keptWithoutName(inPerson, 'in_person', '  ')).toBe(true)
    // A name typed in, another method chosen, or none: not the record as kept.
    expect(keptWithoutName(inPerson, 'in_person', 'Lena Tuttle')).toBe(false)
    expect(keptWithoutName(inPerson, 'text', '')).toBe(false)
    expect(keptWithoutName(inPerson, '', '')).toBe(false)
    // A record that named someone, a record with no sign off, or no record.
    expect(keptWithoutName({ signoff_method: 'in_person', signoff_name: 'Lena Tuttle' }, 'in_person', '')).toBe(false)
    expect(keptWithoutName({ signoff_method: 'verbal', signoff_name: null }, 'verbal', '')).toBe(false)
    expect(keptWithoutName(null, 'in_person', '')).toBe(false)
  })
})

describe('the completion certificate', () => {
  it('names no signer when nobody signed off', async () => {
    const text = pdfText(await generateCertificate({ company, contact, closeout: { ...base, signoff_method: 'verbal', signoff_name: null } } as any))
    expect(text).toContain('Not recorded')
    expect(text.join(' ')).not.toMatch(/Verbal confirmation/)
    // The customer still heads the certificate; nobody is named as signer.
    expect(text.join(' ')).not.toMatch(/signed by/i)
  })

  // Before a name was asked for, In person, Text or Email could be saved
  // with the name left blank. Only Verbal with no name means nobody signed.
  it('keeps a method saved with no name and prints it', async () => {
    for (const [method, label] of [['in_person', 'In person walkthrough'], ['text', 'Text confirmation'], ['email', 'Email confirmation']]) {
      const text = pdfText(await generateCertificate({ company, contact, closeout: { ...base, signoff_method: method, signoff_name: null } } as any))
      expect(text, method).toContain('METHOD')
      expect(text, method).toContain(label)
      expect(text, method).not.toContain('Not recorded')
      // Nobody is named who was not recorded.
      expect(text.join(' '), method).not.toMatch(/signed by/i)
    }
  })

  it('names the signer and the method when they did', async () => {
    const text = pdfText(await generateCertificate({ company, contact, closeout: { ...base, signoff_method: 'verbal', signoff_name: 'Lena Tuttle' } } as any))
    expect(text).toContain('Lena Tuttle')
    expect(text).toContain('Verbal confirmation')
    expect(text.join(' ')).toMatch(/signed by/i)
  })
})

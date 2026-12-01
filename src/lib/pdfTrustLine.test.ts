// first-impression-16: the license number and the insured line a
// contractor types in Settings print on the quote PDF, on every template,
// as they do on the customer's page.

import { describe, expect, it } from 'vitest'
// pdf.js is a large untyped legacy module, so the fixtures go through
// `as any` at the call sites, as pdf.smoke.test.ts does.
import { generateQuote } from './pdf.js'

// Everything the PDF draws, in drawing order, as one string: a line too
// long for its column (the narrow Editorial one) is drawn in two pieces.
function pdfText(result: any): string {
  return [...String(result.doc.output()).matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)].map((m: any) => m[1]).join(' ')
}

const contact = {
  id: '6f1c9b1e-0000-4000-8000-000000000001',
  name: 'Dana Whitfield',
  address: '1150 Cherry Blossom Ln, La Vergne TN',
  job_title: 'Deck rebuild'
}

const items = [
  { description: 'Remove existing deck', section: 'Demolition', qty: 1, rate: 1850, amount: 1850 },
  { description: 'Composite decking', section: 'Decking', qty: 280, unit: 'sq ft', rate: 26.5, amount: 7420 }
]

function quote(company: Record<string, unknown>) {
  return generateQuote({
    company: { name: 'Oak and Stone Builders', phone: '(615) 555-0100', email: 'office@oakandstone.example', ...company },
    contact,
    items,
    quoteId: contact.id,
    status: 'sent'
  } as any)
}

describe('the license and insured line on the quote PDF', () => {
  for (const template of ['classic', 'slate', 'mint', 'editorial']) {
    it(`prints both on the ${template} template`, async () => {
      const text = pdfText(await quote({ estimate_template: template, license_number: 'TN 74211', insured_text: 'Licensed and insured' }))
      expect(text).toContain('Licensed and insured, license TN 74211')
    })

    it(`prints only what is filled in on the ${template} template`, async () => {
      const onlyLicense = pdfText(await quote({ estimate_template: template, license_number: 'TN 74211', insured_text: '' }))
      expect(onlyLicense).toContain('License TN 74211')
      const onlyInsured = pdfText(await quote({ estimate_template: template, license_number: '', insured_text: 'Fully insured' }))
      expect(onlyInsured).toContain('Fully insured')
      const neither = pdfText(await quote({ estimate_template: template }))
      expect(neither).not.toMatch(/licen|insured/i)
    })
  }
})

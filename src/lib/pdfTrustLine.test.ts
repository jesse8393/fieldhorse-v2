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

// Where each piece of text sits on the first page, in points from the top
// of the page, the last line of a wrapped piece included: jsPDF draws a
// wrapped piece as one block, its first line at Td and each next line one
// leading (TL) lower after a T*.
function textBlocks(result: any): Array<{ text: string; top: number; bottom: number }> {
  const out = String(result.doc.output())
  const page = out.slice(0, out.indexOf('endstream'))
  const pageHeight = 841.89
  return [...page.matchAll(/BT\n([\s\S]*?)\nET/g)].map((m) => {
    const block = m[1]
    const leading = Number(/([\d.]+) TL/.exec(block)?.[1] || 0)
    const y = Number(/[\d.]+ ([\d.]+) Td/.exec(block)?.[1] || 0)
    const pieces = [...block.matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)].map((t) => t[1])
    const breaks = (block.match(/T\*/g) || []).length
    return { text: pieces.join(' '), top: pageHeight - y, bottom: pageHeight - (y - breaks * leading) }
  })
}

// How far below the last line of the license and insured line the PROJECT
// label sits, in points.
function gapToProject(result: any): number {
  const blocks = textBlocks(result)
  const trust = blocks.find((b) => /license TN 74211/.test(b.text))
  const project = blocks.find((b) => b.text === 'PROJECT')
  if (!trust || !project) throw new Error('trust line or PROJECT label not drawn')
  return project.top - trust.bottom
}

describe('a long license and insured line on the Slate quote PDF', () => {
  it('pushes the project title down as far as it wraps, so nothing overprints', async () => {
    const short = await quote({ estimate_template: 'slate', license_number: 'TN 74211', insured_text: 'Licensed and insured' })
    const long = await quote({
      estimate_template: 'slate',
      license_number: 'TN 74211',
      insured_text: 'Licensed, bonded and insured in Tennessee, Kentucky and Alabama for residential and commercial work'
    })
    expect(textBlocks(long).find((b) => /license TN 74211/.test(b.text))!.bottom)
      .toBeGreaterThan(textBlocks(long).find((b) => /license TN 74211/.test(b.text))!.top)
    // The same room under the last line whether the line wraps or not.
    expect(gapToProject(long)).toBeGreaterThanOrEqual(gapToProject(short) - 1)
  })
})

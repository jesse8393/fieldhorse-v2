// The quote PDF says Quote (owner call 2, 2026-12-02; docs/design/naming.md).
// It printed ESTIMATE in every design, Estimate total and Estimate # in the
// rows, "this estimate" in the approval block, and saved as Proposal_....pdf.
// Every design prints QUOTE now and the file saves as Quote_....pdf; the
// rest of the file name keeps its pattern. "At time of estimating" is the
// verb and stays.
import { describe, expect, it } from 'vitest'
import { generateQuote } from './pdf.js'

// Every string the PDF draws, in drawing order.
function pdfText(result: any): string[] {
  return [...String(result.doc.output()).matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)].map((m: any) => m[1])
}

const OLD_WORD = /\b(estimates?|proposals?|bids?)\b/i

const company = { name: 'Parker Construction Co.', phone: '(615) 555-0100', email: 'office@parker.example' }
const contact = { id: '6f1c9b1e-0000-4000-8000-000000000001', name: 'Jordan Reed', job_title: 'Driveway replacement', address: '18 Larkspur Ln' }
const items = [
  { description: 'Excavate and grade', section: 'Site', qty: 1, rate: 2200, amount: 2200 },
  { description: 'Stamped border', qty: 1, rate: 950, amount: 950, is_optional: true }
]

function quote(template: string, over: Record<string, unknown> = {}) {
  return generateQuote({ company: { ...company, estimate_template: template }, contact, items, ...over } as any)
}

describe('the quote PDF', () => {
  for (const template of ['classic', 'slate', 'mint', 'editorial']) {
    it(`prints Quote, never Estimate or Proposal, in the ${template} design`, async () => {
      const result = await quote(template)
      const text = pdfText(result)
      expect(text.filter((s) => OLD_WORD.test(s))).toEqual([])
      expect(text.join(' ')).toMatch(/\bQUOTE\b|\bQuote\b/)
      // No valid until date of its own, so the footer says how long it holds.
      expect(text.join(' ')).toMatch(/Quote valid for 30 days\./)
    })

    it(`saves as Quote_<number>_<name>.pdf in the ${template} design`, async () => {
      const result = await quote(template)
      expect(result.filename).toBe(`Quote_${result.number}_Jordan_Reed.pdf`)
    })
  }

  it('says this quote in the approval block once it is approved', async () => {
    const result = await quote('classic', {
      status: 'approved',
      approval: { approved_by_name: 'Jordan Reed', approved_at: '2026-11-20T15:00:00Z', approval_method: 'esign_link' }
    })
    const text = pdfText(result).join(' ')
    expect(text).not.toMatch(OLD_WORD)
  })

  it('heads the slate design with QUOTE NO. and the mint and editorial designs with Quote #', async () => {
    expect(pdfText(await quote('slate'))).toContain('QUOTE NO.')
    for (const template of ['mint', 'editorial']) {
      const text = pdfText(await quote(template))
      expect(text, template).toContain('Quote #')
      expect(text, template).toContain('QUOTE')
    }
  })
})

describe('the approved quote record', () => {
  it.each(['classic', 'mint', 'slate', 'editorial', 'fieldhorse'])('keeps signed scope and total consistent in %s', async (estimate_template) => {
    const result = await quote(estimate_template, {
      company: { ...company, estimate_template, timezone: 'America/Chicago' },
      contact: { ...contact, amount: 4500.75 },
      items: [{ description: 'Patio', amount: 0 }],
      changeOrders: [{ status: 'approved', amount: 350.5 }, { status: 'sent', amount: 1000 }],
      status: 'approved', issuedAt: '2026-11-02',
      approval: { approved_by_name: 'Sam Lopez', approved_at: '2026-11-10T05:30:00Z' }
    })
    const text = pdfText(result).join(' ')
    expect(text).toContain('$4,500.75')
    expect(text).toContain('Approved change orders')
    expect(text).toContain('$350.50')
    expect(text).toContain('$4,851.25')
    expect(text).toContain('Approved by Sam Lopez on November 9, 2026.')
    expect(text).not.toMatch(/signing below|network address|CUSTOMER SIGNATURE/i)
    expect(text).toMatch(/November 2, 2026|11\/02\/2026/)
  })

  it('never attributes a signature based on customer name alone', async () => {
    const result = await quote('classic', { status: 'approved' })
    const text = pdfText(result).join(' ')
    expect(text).toContain('APPROVAL Approved.')
    expect(text).not.toMatch(/Approved by Jordan|Signing below/)
  })
})

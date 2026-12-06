import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, newFakeDb, recordingFetch, type FakeDb, type Outbound } from './functionTestDb.ts'

// What a customer or a teammate reads in the emails the app sends
// (first-impression-22, first-impression-19, first-impression-24): the quote
// email gives the total, the valid until date and the contractor's phone and
// names the company once, every email names the sender once, and the brand
// is spelled Fieldhorse.

let db: FakeDb
let outbound: Outbound[] = []
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(db) }))

const ORG = '0b0b0b0b-0000-4000-8000-000000000002'
const OWNER = 'user-owner'
const COMPANY = 'Oak and Stone Builders'
const PHONE = '(512) 555-0142'

beforeEach(() => {
  db = newFakeDb({
    organizations: [{ id: ORG, name: COMPANY }],
    org_members: [{ id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null }],
    profiles: [{ user_id: OWNER, org_id: ORG, company_name: COMPANY, company_email: 'office@oakstone.example.test', company_phone: PHONE }],
    fh_org_settings: [{ org_id: ORG, timezone: 'America/Chicago' }],
    fh_clients: [{ id: 'client-1', org_id: ORG, user_id: OWNER, name: 'Dana Whitfield', email: 'dana@example.test' }],
    fh_contacts: [{ id: 'job-1', org_id: ORG, user_id: OWNER, client_id: 'client-1', name: 'Dana Whitfield', job_title: 'Deck rebuild', amount: 20458, quote_expires_at: '2026-12-29T05:59:59.999Z', email: 'dana@example.test', stage: 'lead', proposal_status: 'draft' }],
    // The end of December 28 in the company's zone, as the app stores it.
    fh_quotes: [{ id: 'q1', org_id: ORG, user_id: OWNER, client_id: 'client-1', title: 'Deck rebuild', status: 'draft', amount: 20458, expires_at: '2026-12-29T05:59:59.999Z', job_id: null }],
    fh_quote_items: [
      { id: 'i1', quote_id: 'q1', contact_id: null, amount: 12000, qty: 1, rate: 12000, is_optional: false, is_excluded: false },
      { id: 'i2', quote_id: 'q1', contact_id: null, amount: 8458, qty: 1, rate: 8458, is_optional: false, is_excluded: false },
      { id: 'i3', quote_id: 'q1', contact_id: null, amount: 900, qty: 1, rate: 900, is_optional: true, is_excluded: false },
      { id: 'i4', quote_id: 'q1', contact_id: null, amount: 500, qty: 1, rate: 500, is_optional: false, is_excluded: true }
    ],
    fh_invoices: [{ id: 'inv-2', org_id: ORG, user_id: OWNER, contact_id: 'job-1', client_id: 'client-1', title: 'Draw 2', description: null, amount: 5000, status: 'draft', due_at: null, issued_at: null, sequence_number: 2, updated_at: '2026-11-10T00:00:00Z' }],
    fh_job_partners: [], fh_change_orders: [], fh_notes: [], fh_closeouts: [], fh_public_links: [], org_invites: []
  })
  db.users = { 'tok-owner': { id: OWNER, email: 'riley@example.test' } }
  outbound = []
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-02T15:00:00Z'))
  vi.stubEnv('SUPABASE_URL', 'https://db.example.test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service')
  vi.stubEnv('SUPABASE_ANON_KEY', 'test-anon')
  vi.stubEnv('RESEND_API_KEY', 're_test')
  vi.stubEnv('SEND_EMAIL_FROM', 'notifications@mail.example.test')
  vi.stubEnv('SEND_EMAIL_FROM_NAME', '')
  vi.stubEnv('URL', 'https://app.example.test')
  vi.stubGlobal('fetch', vi.fn(recordingFetch(outbound)))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

async function mailFrom(name: string, body: Record<string, unknown>) {
  const handler = (await import(`../../netlify/functions/${name}.js`)).default
  const res = await handler(new Request(`https://app.example.test/api/${name}`, {
    method: 'POST', headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' }, body: JSON.stringify(body)
  }))
  expect(res.status).toBe(200)
  return outbound.find((o) => o.host === 'api.resend.com')!.body
}

// The words a reader sees in the HTML part, tags and entities removed.
function readText(html: string) {
  return html
    .replace(/<head>[\s\S]*?<\/head>/, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}
const count = (text: string, word: string) => text.split(word).length - 1

const pdf = `${OWNER}/quotes/q1/a.pdf`
const quoteBody = { quote_id: 'q1', sender_user_id: OWNER, recipient_email: 'dana@example.test', recipient_name: 'Dana Whitfield', storage_path: pdf }
const jobBody = { contact_id: 'job-1', sender_user_id: OWNER, recipient_email: 'dana@example.test', recipient_name: 'Dana Whitfield', storage_path: pdf }

describe('the quote email states the quote (first-impression-22)', () => {
  it('gives the total with cents, the valid until date and the phone in both parts', async () => {
    const mail = await mailFrom('send-quote', quoteBody)
    const seen = readText(mail.html)
    // Base lines only: the optional and the excluded line are not counted.
    expect(seen).toContain('$20,458.00')
    expect(seen).toContain('Valid until December 28')
    expect(seen).toContain(PHONE)
    expect(mail.html).toContain('href="tel:5125550142"')
    expect(mail.text).toContain('Total: $20,458.00')
    expect(mail.text).toContain('Valid until December 28')
    expect(mail.text).toContain(PHONE)
  })

  it('reads the job proposal the same way, from the job amount', async () => {
    const mail = await mailFrom('send-quote', jobBody)
    const seen = readText(mail.html)
    expect(seen).toContain('$20,458.00')
    expect(seen).toContain('Valid until December 28')
    expect(seen).toContain(PHONE)
  })

  // Wave 2: the email opens with the company (its logo, or its name when
  // there is none) and signs off with it once; never a third time.
  it('names the company at the top and once in the sign off, below the button', async () => {
    const mail = await mailFrom('send-quote', quoteBody)
    const seen = readText(mail.html)
    expect(count(seen, COMPANY)).toBe(2)
    expect(seen.indexOf(COMPANY)).toBe(0)
    expect(seen.lastIndexOf(COMPANY)).toBeGreaterThan(seen.indexOf('View and approve'))
    expect(seen).not.toContain('Sent on behalf of')
    expect(count(mail.text, COMPANY)).toBe(1)
  })

  it('leaves out the date and the phone when the quote and the company have none', async () => {
    db.tables.fh_quotes[0].expires_at = null
    db.tables.profiles[0].company_phone = null
    const mail = await mailFrom('send-quote', quoteBody)
    expect(readText(mail.html)).toContain('$20,458.00')
    expect(mail.html).not.toContain('Valid until')
    expect(mail.text).not.toContain('Valid until')
    expect(mail.html).not.toContain('tel:')
  })

  // The phone field is free text. A tap calls the main number only: the
  // digits of an extension or a second number used to be run onto it,
  // which made a number that does not exist.
  it('calls the main number when the phone has an extension', async () => {
    db.tables.profiles[0].company_phone = '(512) 555-0142 ext. 12'
    const mail = await mailFrom('send-quote', quoteBody)
    expect(mail.html).toContain('href="tel:5125550142"')
    expect(readText(mail.html)).toContain('(512) 555-0142 ext. 12')
    expect(mail.text).toContain('(512) 555-0142 ext. 12')
  })

  // The same number reads the same way in the email as on the attached
  // PDF, whatever way it was typed in Settings (formatPhone).
  it('prints the phone the way the PDF does', async () => {
    for (const typed of ['5125550142', '512-555-0142', '+1 512 555 0142']) {
      outbound.length = 0
      db.tables.profiles[0].company_phone = typed
      const mail = await mailFrom('send-quote', quoteBody)
      expect(readText(mail.html), typed).toContain(PHONE)
      expect(mail.text, typed).toContain(PHONE)
      expect(mail.html, typed).toContain('href="tel:')
      expect(readText(mail.html), typed).not.toContain(typed)
      expect(mail.text, typed).not.toContain(typed)
    }
  })

  it('links only a number a phone can dial, and prints the rest as typed', async () => {
    const { renderQuoteHtml } = await import('../../netlify/functions/send-quote.js')
    const render = (phone: string) => renderQuoteHtml({
      greeting: 'Hi Dana,', customMessage: '', jobTitle: 'Deck rebuild', approveUrl: '', senderLine: COMPANY, totalLabel: '', validUntil: '', phone
    })
    const telOf = (phone: string) => /href="tel:([^"]*)"/.exec(render(phone))?.[1] ?? ''
    expect(telOf('512-555-0142 x12')).toBe('5125550142')
    expect(telOf('512.555.0142 extension 3')).toBe('5125550142')
    expect(telOf('512-555-0142 or 512-555-0199')).toBe('5125550142')
    expect(telOf('512-555-0142, 512-555-0199')).toBe('5125550142')
    expect(telOf('Office 512-555-0142 / cell 512-555-0199')).toBe('5125550142')
    expect(telOf('+1 512 555 0142')).toBe('+15125550142')
    expect(telOf('1-512-555-0142')).toBe('15125550142')
    expect(telOf('+44 20 7946 0958')).toBe('+442079460958')
    // Too short, or two numbers run together: no link, the text stays.
    for (const phone of ['555-0142', '5125550142 5125550199', 'call the office']) {
      expect(telOf(phone), phone).toBe('')
      expect(render(phone)).toContain(phone)
    }
  })

  it('writes a date in another year with its year', async () => {
    db.tables.fh_quotes[0].expires_at = '2027-01-16T05:59:59.999Z'
    const mail = await mailFrom('send-quote', quoteBody)
    expect(readText(mail.html)).toContain('Valid until January 15, 2027')
  })

  it('reads a bare date as that day, and an unknown zone as the default one', async () => {
    const { validUntilLabel } = await import('../../netlify/functions/send-quote.js')
    const now = new Date('2026-12-02T15:00:00Z')
    expect(validUntilLabel('2026-12-28', 'Pacific/Kiritimati', now)).toBe('December 28')
    expect(validUntilLabel('2026-12-29T05:59:59.999Z', 'Not/AZone', now)).toBe('December 28')
    expect(validUntilLabel('2026-12-29T05:59:59.999Z', 'Asia/Tokyo', now)).toBe('December 29')
    expect(validUntilLabel('', 'America/Chicago', now)).toBe('')
    expect(validUntilLabel('soon', 'America/Chicago', now)).toBe('')
  })
})

// The sign off names the company once; the line under the card that named
// it again ("Sent on behalf of") is gone. The partner invite also names it
// in the sentence that says who added the partner.
describe('every email signs off once (first-impression-22, first-impression-24)', () => {
  const senders: Record<string, { body: Record<string, unknown>; times: number }> = {
    'send-invoice': { times: 1, body: { contact_id: 'job-1', invoice_id: 'inv-2', invoice_updated_at: '2026-11-10T00:00:00Z', sender_user_id: OWNER, recipient_email: 'dana@example.test', storage_path: pdf, amount_due: 5000 } },
    'send-certificate': { times: 1, body: { contact_id: 'job-1', sender_user_id: OWNER, recipient_email: 'dana@example.test', storage_path: pdf } },
    'send-message': { times: 1, body: { contact_id: 'job-1', sender_user_id: OWNER, recipient_email: 'dana@example.test', body: 'The crew starts Monday at 7.' } },
    'partner-invite': { times: 2, body: { job_id: 'job-1', partner_email: 'sam@example.test', invited_by_user_id: OWNER, send_email: true, partner_name: 'Sam' } }
  }
  for (const [name, { body, times }] of Object.entries(senders)) {
    it(`${name} says the company name ${times === 1 ? 'once' : 'twice, once in the sign off'}`, async () => {
      const mail = await mailFrom(name, body)
      const seen = readText(mail.html)
      expect(count(seen, COMPANY)).toBe(times)
      expect(seen).not.toContain('Sent on behalf of')
    })
  }
})

describe('the invoice email says how to pay without naming the company twice (first-impression-5, first-impression-22)', () => {
  it('asks the customer to call or text us at the company phone', async () => {
    const mail = await mailFrom('send-invoice', { contact_id: 'job-1', invoice_id: 'inv-2', invoice_updated_at: '2026-11-10T00:00:00Z', sender_user_id: OWNER, recipient_email: 'dana@example.test', storage_path: pdf, amount_due: 5000 })
    expect(readText(mail.html)).toContain('To pay, call or text us at')
    expect(mail.text).toContain('To pay, call or text us at')
  })
})

describe('the partner invite fits a phone (first-impression-24)', () => {
  it('carries the viewport head and no fixed width', async () => {
    const mail = await mailFrom('partner-invite', { job_id: 'job-1', partner_email: 'sam@example.test', invited_by_user_id: OWNER, send_email: true, partner_name: 'Sam', partner_role: 'Estimator' })
    expect(mail.html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
    expect(mail.html).not.toMatch(/width="\d+"/)
  })

  it('the team invite carries the viewport head too', async () => {
    const mail = await mailFrom('org-invite-create', { email: 'new@example.test', role: 'foreman', org_id: ORG })
    expect(mail.html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
    expect(mail.html).not.toMatch(/width="\d+"/)
  })
})

describe('the brand is spelled Fieldhorse (first-impression-19)', () => {
  it('in the team invite subject, body, button and From name', async () => {
    const mail = await mailFrom('org-invite-create', { email: 'new@example.test', role: 'foreman', org_id: ORG })
    expect(mail.subject).toBe(`You're invited to join ${COMPANY} on Fieldhorse`)
    expect(mail.text).toContain(`join ${COMPANY} on Fieldhorse as a foreman.`)
    expect(readText(mail.html)).toMatch(/^Fieldhorse Join /)
    expect(mail.html).toContain('>Accept invite</a>')
    expect(JSON.stringify(mail)).not.toContain('FieldHorse')
    expect(JSON.stringify(mail)).not.toContain('→')
  })

  it('in the From name a company without a name falls back to', async () => {
    db.tables.organizations[0].name = null
    const team = await mailFrom('org-invite-create', { email: 'new@example.test', role: 'foreman', org_id: ORG })
    expect(team.from).toBe('"Fieldhorse" <notifications@mail.example.test>')

    outbound.length = 0
    db.tables.profiles[0].company_name = null
    db.tables.profiles[0].full_name = null
    const partner = await mailFrom('partner-invite', { job_id: 'job-1', partner_email: 'sam@example.test', invited_by_user_id: OWNER, send_email: true })
    expect(partner.from).toBe('"Fieldhorse" <notifications@mail.example.test>')
  })

  // Every string a server function can send or show, comments left out.
  it('in every string literal under netlify/functions and supabase/functions', () => {
    const root = process.cwd()
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : files(path)
      return /\.(m?js|ts)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : []
    })
    const scanned = [...files(join(root, 'netlify/functions')), ...files(join(root, 'supabase/functions'))]
    expect(scanned.some((f) => f.endsWith('org-invite-create.js'))).toBe(true)
    const hits: string[] = []
    for (const file of scanned) {
      const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
      const visit = (node: ts.Node) => {
        if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
          || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && node.text.includes('FieldHorse')) {
          hits.push(`${file.slice(root.length + 1)}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`)
        }
        ts.forEachChild(node, visit)
      }
      visit(sf)
    }
    expect(hits).toEqual([])
  })
})

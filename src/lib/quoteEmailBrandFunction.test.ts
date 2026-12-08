import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, newFakeDb, recordingFetch, type FakeDb, type Outbound } from './functionTestDb.ts'

// The quote email in the contractor's brand (first-impression-22, wave 2):
// it opens with the company's logo, or its name when there is none; its one
// button is in the company's accent, the accent the customer page uses,
// with text that reads at 4.5 to 1 or better, else ink; and a note the
// owner typed on the Preview goes into it. The provider is a recording
// fetch: nothing is ever sent.

let db: FakeDb
let outbound: Outbound[] = []
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(db) }))

const ORG = '0b0b0b0b-0000-4000-8000-000000000002'
const OWNER = 'user-owner'
const COMPANY = 'Oak and Stone Builders'
const LOGO = 'https://files.example.test/logos/oak-and-stone.png'

beforeEach(() => {
  db = newFakeDb({
    organizations: [{ id: ORG, name: COMPANY }],
    org_members: [{ id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null }],
    profiles: [{ user_id: OWNER, org_id: ORG, company_name: COMPANY, company_email: 'office@oakstone.example.test', company_phone: '(512) 555-0142', logo_url: null, brand_accent_hex: null }],
    fh_org_settings: [{ org_id: ORG, timezone: 'America/Chicago' }],
    fh_clients: [{ id: 'client-1', org_id: ORG, user_id: OWNER, name: 'Dana Whitfield', email: 'dana@example.test' }],
    fh_quotes: [{ id: 'q1', org_id: ORG, user_id: OWNER, client_id: 'client-1', title: 'Deck rebuild', status: 'draft', amount: 20458, expires_at: '2026-12-29T05:59:59.999Z', job_id: null }],
    fh_quote_items: [{ id: 'i1', quote_id: 'q1', contact_id: null, amount: 20458, qty: 1, rate: 20458, is_optional: false, is_excluded: false }],
    fh_contacts: [], fh_change_orders: [], fh_notes: [], fh_public_links: []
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

const body = { quote_id: 'q1', sender_user_id: OWNER, recipient_email: 'dana@example.test', recipient_name: 'Dana Whitfield', storage_path: `${OWNER}/quotes/q1/a.pdf` }

async function quoteMail(extra: Record<string, unknown> = {}) {
  const handler = (await import('../../netlify/functions/send-quote.js')).default
  const res = await handler(new Request('https://app.example.test/api/send-quote', {
    method: 'POST', headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' }, body: JSON.stringify({ ...body, ...extra })
  }))
  expect(res.status).toBe(200)
  const sent = outbound.filter((o) => o.host === 'api.resend.com')
  expect(sent).toHaveLength(1)
  return sent[0].body as { html: string; text: string }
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

// The View and approve button's own style.
function buttonStyle(html: string) {
  const tag = /<a [^>]*>View and approve<\/a>/.exec(html)?.[0] ?? ''
  const style = /style="([^"]*)"/.exec(tag)?.[1] ?? ''
  const read = (prop: string) => new RegExp(`(?:^|;)${prop}:([^;]+)`).exec(style)?.[1]?.trim().toUpperCase() ?? ''
  return { background: read('background'), color: read('color') }
}

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('the quote email opens with the company (first-impression-22)', () => {
  it('opens with the company name when no logo is on file, and signs off with it once', async () => {
    const mail = await quoteMail()
    const seen = readText(mail.html)
    expect(seen.startsWith(COMPANY), seen.slice(0, 80)).toBe(true)
    expect(seen.indexOf(COMPANY)).toBeLessThan(seen.indexOf('Hi Dana,'))
    // Once at the top and once in the sign off, never a third time.
    expect(seen.split(COMPANY).length - 1).toBe(2)
    expect(seen.lastIndexOf(COMPANY)).toBeGreaterThan(seen.indexOf('View and approve'))
  })

  it('opens with the logo when one is on file, named for a reader with images off', async () => {
    db.tables.profiles[0].logo_url = LOGO
    const mail = await quoteMail()
    const img = /<img [^>]*>/.exec(mail.html)?.[0] ?? ''
    expect(img).toContain(`src="${LOGO}"`)
    expect(img).toContain(`alt="${COMPANY}"`)
    expect(mail.html.indexOf(img)).toBeLessThan(mail.html.indexOf('Hi Dana,'))
    // The logo names the company at the top, so the name is written once, in the sign off.
    expect(readText(mail.html).split(COMPANY).length - 1).toBe(1)
  })

  it('never puts a logo address that is not a web address in the email', async () => {
    for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'http://files.example.test/logo.png" onerror="x']) {
      outbound.length = 0
      db.tables.profiles[0].logo_url = bad
      const mail = await quoteMail()
      expect(mail.html, bad).not.toContain('<img')
      expect(readText(mail.html).startsWith(COMPANY), bad).toBe(true)
    }
  })
})

describe('the quote email button is in the company accent (first-impression-22)', () => {
  it('uses the default copper, the customer page button color, with white text when no accent is set', async () => {
    const mail = await quoteMail()
    expect(buttonStyle(mail.html)).toEqual({ background: '#AD4029', color: '#FFFFFF' })
    expect(mail.html).not.toContain('#C9963A')
  })

  it('uses the company accent, with the text that reads on it, or ink when neither text reads', async () => {
    // A middle gray carries neither white nor ink text at 4.5 to 1.
    const grays = Array.from({ length: 256 }, (_, v) => `#${v.toString(16).padStart(2, '0').repeat(3).toUpperCase()}`)
    const middle = grays.find((hex) => contrast(hex, '#FFFFFF') < 4.5 && contrast(hex, '#141414') < 4.5)!
    expect(middle).toBeTruthy()
    const cases: Array<[string, { background: string; color: string }]> = [
      ['#1D5536', { background: '#1D5536', color: '#FFFFFF' }],
      ['#E6C278', { background: '#E6C278', color: '#141414' }],
      [middle, { background: '#141414', color: '#FFFFFF' }],
      // Not a color: the default copper.
      ['teal', { background: '#AD4029', color: '#FFFFFF' }]
    ]
    for (const [accent, want] of cases) {
      outbound.length = 0
      db.tables.profiles[0].brand_accent_hex = accent
      const mail = await quoteMail()
      const got = buttonStyle(mail.html)
      expect(got, accent).toEqual(want)
      expect(contrast(got.background, got.color), accent).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps 4.5 to 1 for any accent', async () => {
    const { accentButton } = await import('../../netlify/functions/lib/email.js')
    for (let v = 0; v < 256; v += 5) {
      for (const hex of [`#${v.toString(16).padStart(2, '0').repeat(3)}`, `#${v.toString(16).padStart(2, '0')}4020`, `#20${v.toString(16).padStart(2, '0')}80`]) {
        const { background, color } = accentButton(hex)
        expect(contrast(background, color), hex).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

describe('the quote email carries the note typed on the Preview (first-impression-22)', () => {
  it('puts the note after the greeting, above the total, in both parts, and keeps the attachment line', async () => {
    const note = 'Thanks for walking the yard with me on Tuesday.\nThe railing color is your pick.'
    const mail = await quoteMail({ sender_message: note })
    const seen = readText(mail.html)
    expect(seen).toContain('Thanks for walking the yard with me on Tuesday.')
    expect(mail.html).toContain('Tuesday.<br>The railing color is your pick.')
    expect(seen.indexOf('Thanks for walking')).toBeGreaterThan(seen.indexOf('Hi Dana,'))
    expect(seen.indexOf('Thanks for walking')).toBeLessThan(seen.indexOf('$20,458.00'))
    expect(seen).toContain('Please find the quote for Deck rebuild attached.')
    expect(mail.text).toContain(note)
    expect(mail.text.indexOf(note)).toBeLessThan(mail.text.indexOf('Total: $20,458.00'))
  })

  it('escapes the note', async () => {
    const mail = await quoteMail({ sender_message: '<b>bold</b> & "quoted"' })
    expect(mail.html).not.toContain('<b>bold</b>')
    expect(mail.html).toContain('&lt;b&gt;bold&lt;/b&gt; &amp; &quot;quoted&quot;')
  })
})

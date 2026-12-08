import { describe, expect, it } from 'vitest'
import {
  buildLeadRows, buildQuoteRows, followUpLine, jobsByLead, leadChip, leadFromText, leadStage, listedLeads, listedQuotes, nextVisitByLead, pickLeadVisit, quoteChip,
  sortLeads, visitDay, visitTime
} from './leadsView.ts'
import type { LeadRow, QuoteRow } from './queries.ts'
import { formatPhone } from './utils.ts'

const CLIENT = { id: 'cl-1', name: 'Jeff Roy', phone: '555-0101', email: null, address: '412 Burkitt Station Rd' }
const NOW = new Date(2026, 9, 8, 10, 0, 0)

function lead(partial: Partial<LeadRow>): LeadRow {
  return {
    id: 'l', user_id: 'u', org_id: 'o', client_id: 'cl-1', origin_contact_id: null, title: null, notes: null,
    source: null, referred_by: null, job_type: null, follow_up_on: null, last_contact: null, quote_id: null,
    status: 'open', created_at: '2026-10-01T12:00:00.000Z', updated_at: '2026-10-01T12:00:00.000Z',
    fh_clients: CLIENT, ...partial
  }
}

function quote(partial: Partial<QuoteRow>): QuoteRow {
  return {
    id: 'q', user_id: 'u', org_id: 'o', client_id: 'cl-1', origin_contact_id: null, lead_id: null, job_id: null,
    title: null, job_type: null, scope_text: null, terms_text: null, exclusions_text: null, amount: 0,
    status: 'draft', sent_at: null, expires_at: null, approved_version_id: null, change_request_note: null,
    change_requested_at: null, created_at: '2026-10-01T12:00:00.000Z', updated_at: '2026-10-01T12:00:00.000Z',
    fh_clients: CLIENT, ...partial
  }
}

describe('sortLeads', () => {
  it('puts the soonest follow up first, no date last, then the newest', () => {
    const rows = sortLeads([
      lead({ id: 'none-old', created_at: '2026-09-01T00:00:00.000Z' }),
      lead({ id: 'none-new', created_at: '2026-10-01T00:00:00.000Z' }),
      lead({ id: 'later', follow_up_on: '2026-10-12' }),
      lead({ id: 'soon', follow_up_on: '2026-10-09' })
    ])
    expect(rows.map((r) => r.id)).toEqual(['soon', 'later', 'none-new', 'none-old'])
  })
})

describe('listedLeads', () => {
  it('keeps open and quoted leads and drops lost ones', () => {
    const rows = listedLeads([lead({ id: 'a' }), lead({ id: 'b', status: 'quoted' }), lead({ id: 'c', status: 'lost' })])
    expect(rows.map((r) => r.id)).toEqual(['a', 'b'])
  })
})

describe('nextVisitByLead and leadChip', () => {
  it('finds the soonest visit from now on and names the chip', () => {
    const visits = nextVisitByLead([
      { lead_id: 'a', start_at: '2026-10-12T14:00:00.000Z' },
      { lead_id: 'a', start_at: '2026-10-10T14:00:00.000Z' },
      { lead_id: 'a', start_at: '2026-10-01T14:00:00.000Z' },
      { lead_id: null, start_at: '2026-10-09T14:00:00.000Z' }
    ], NOW)
    expect(visits.get('a')?.toISOString()).toBe('2026-10-10T14:00:00.000Z')
    expect(leadChip({ status: 'open' }, visits.get('a'))).toEqual({ label: 'Visit booked', tone: 'info' })
    expect(leadChip({ status: 'open' }, undefined)).toBeNull()
    expect(leadChip({ status: 'quoted' }, undefined)).toEqual({ label: 'Quoted', tone: 'success' })
    expect(leadChip({ status: 'lost' }, visits.get('a'))).toEqual({ label: 'Lost', tone: 'neutral' })
  })

  it('writes the day without a year and no dash', () => {
    expect(visitDay(new Date(2026, 9, 10, 9))).toBe('Sat, Oct 10')
  })
})

describe('followUpLine', () => {
  it('says today, a past day or a coming day', () => {
    expect(followUpLine({ follow_up_on: '2026-10-08' }, NOW)).toBe('Follow up today')
    expect(followUpLine({ follow_up_on: '2026-10-02' }, NOW)).toBe('Follow up was Oct 2')
    expect(followUpLine({ follow_up_on: '2026-10-12' }, NOW)).toBe('Follow up Oct 12')
    expect(followUpLine({ follow_up_on: null }, NOW)).toBeNull()
  })
})

describe('buildLeadRows and buildQuoteRows', () => {
  it('links each row to its own record and narrows by the search', () => {
    const rows = buildLeadRows([lead({ id: 'a', title: 'Drainage' }), lead({ id: 'b', title: 'Patio' })], { search: 'pat', now: NOW })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'b', title: 'Jeff Roy', subline: 'Patio', to: '/leads/b', money: null })
  })

  it('shows quote money only to roles that may see it, and no lost quotes', () => {
    const quotes = [quote({ id: 'a', title: 'Repour', amount: 46200, status: 'sent' }), quote({ id: 'b', status: 'lost' })]
    const shown = buildQuoteRows(quotes, { showMoney: true })
    expect(shown).toHaveLength(1)
    expect(shown[0]).toMatchObject({ to: '/quotes/a', money: '$46,200.00', chip: { label: 'Sent', tone: 'info' } })
    expect(buildQuoteRows(quotes, { showMoney: false })[0].money).toBeNull()
  })
})

// flows-sales-13: the Quotes tab on Jobs reads like the Quotes list: what
// needs the owner first, then the longest wait, with how long it has
// waited, and a quote whose date has passed is Expired, never Sent.
describe('buildQuoteRows orders and words quotes as the Quotes list does', () => {
  const day = 24 * 3600e3
  const at = (days: number) => new Date(NOW.getTime() - days * day).toISOString()
  const rows = [
    quote({ id: 'yesterday', title: 'Sent yesterday', status: 'sent', sent_at: at(1), updated_at: at(1) }),
    quote({ id: 'twenty', title: 'Sent twenty days ago', status: 'viewed', sent_at: at(20), updated_at: at(18) }),
    quote({ id: 'tomorrow', title: 'Runs out tomorrow', status: 'sent', sent_at: at(6), expires_at: at(-1), updated_at: at(6) }),
    quote({ id: 'draft', title: 'Fresh draft', status: 'draft', updated_at: at(0) }),
    quote({ id: 'ran-out', title: 'Ran out', status: 'sent', sent_at: at(32), expires_at: at(2), updated_at: at(32) }),
    quote({ id: 'asked', title: 'Asked for changes', status: 'changes_requested', sent_at: at(5), change_requested_at: at(0.1), updated_at: at(0.1) })
  ]

  it('puts what needs the owner first, then the longest wait, then drafts', () => {
    expect(buildQuoteRows(rows, { showMoney: true, now: NOW }).map((r) => r.id)).toEqual(['asked', 'tomorrow', 'ran-out', 'twenty', 'yesterday', 'draft'])
  })

  it('says how long it has waited and when it runs out, and names an expired quote Expired', () => {
    const byId = new Map(buildQuoteRows(rows, { showMoney: true, now: NOW }).map((r) => [r.id, r]))
    expect(byId.get('tomorrow')?.subline).toBe('Runs out tomorrow · Sent 6 days ago · Expires tomorrow')
    expect(byId.get('twenty')?.subline).toBe('Sent twenty days ago · Sent 20 days ago')
    expect(byId.get('draft')?.subline).toBe('Fresh draft')
    // The label is what this lane sets; the tone is the chip table's own,
    // whatever the design lane makes it.
    expect(byId.get('ran-out')?.chip?.label).toBe('Expired')
    expect(byId.get('ran-out')?.chip).toEqual(quoteChip({ status: 'expired' }))
    expect(byId.get('ran-out')?.subline).toMatch(/^Ran out · Sent 32 days ago · Expired /)
    expect(byId.get('yesterday')?.chip?.label).toBe('Sent')
    expect(byId.get('yesterday')?.chip).toEqual(quoteChip({ status: 'sent' }))
  })
})

// formats-12: a lead's site visit time reads "9:00 am", the way every
// other screen prints a time.
describe('visitTime', () => {
  it('writes the time with am or pm in lower case', () => {
    expect(visitTime(new Date(2026, 10, 18, 9, 0))).toBe('9:00 am')
    expect(visitTime(new Date(2026, 10, 18, 16, 30))).toBe('4:30 pm')
  })
})

// flows-sales-8: a deal that became a job is one job. Its lead and its
// quote stay as records, and stop being counted as open work.
describe('a lead whose quote became a job', () => {
  const won = lead({ id: 'l-won', status: 'quoted', quote_id: 'q-won' })
  const wonQuote = quote({ id: 'q-won', lead_id: 'l-won', job_id: 'c-won', status: 'approved' })

  it('finds the job through the quote, from either link', () => {
    expect([...jobsByLead([won], [wonQuote])]).toEqual([['l-won', 'c-won']])
    // The quote names its lead, though the lead never got its quote_id.
    expect(jobsByLead([lead({ id: 'l-won' })], [wonQuote]).get('l-won')).toBe('c-won')
    // The lead names its quote, though the quote has no lead_id (an older row).
    expect(jobsByLead([won], [quote({ id: 'q-won', job_id: 'c-won' })]).get('l-won')).toBe('c-won')
    // A quote with no job, or no quotes at all, makes no lead a job.
    expect(jobsByLead([won], [quote({ id: 'q-won', lead_id: 'l-won' })]).size).toBe(0)
    expect(jobsByLead([won], undefined).size).toBe(0)
  })

  it('is not an open lead, and its quote is not an open quote', () => {
    const leads = [lead({ id: 'a' }), won, lead({ id: 'c', status: 'lost' })]
    expect(listedLeads(leads, [wonQuote]).map((r) => r.id)).toEqual(['a'])
    expect(listedQuotes([wonQuote, quote({ id: 'q-open', status: 'sent' }), quote({ id: 'q-lost', status: 'lost' })]).map((q) => q.id)).toEqual(['q-open'])
    expect(buildLeadRows(leads, { now: NOW, quotes: [wonQuote] }).map((r) => r.id)).toEqual(['a'])
    expect(buildQuoteRows([wonQuote], { showMoney: true })).toEqual([])
  })

  it('stays listed while its quote has no job yet', () => {
    expect(listedLeads([won], [quote({ id: 'q-won', lead_id: 'l-won', status: 'approved' })]).map((r) => r.id)).toEqual(['l-won'])
  })
})

// flows-sales-12: the stage decides the chip on a row and which button
// is gold on the lead.
describe('leadStage and the row chip', () => {
  it('goes job, lost, quoted, visit booked, open', () => {
    expect(leadStage({ status: 'quoted', quote_id: 'q' }, { jobId: 'c-won', hasVisit: true })).toBe('job')
    expect(leadStage({ status: 'lost', quote_id: null }, { jobId: null, hasVisit: true })).toBe('lost')
    expect(leadStage({ status: 'quoted', quote_id: 'q' }, { jobId: null, hasVisit: true })).toBe('quoted')
    expect(leadStage({ status: 'open', quote_id: null }, { jobId: null, hasVisit: true })).toBe('visit')
    expect(leadStage({ status: 'open', quote_id: null }, { jobId: null, hasVisit: false })).toBe('open')
    // Marked quoted, but the quote is gone: the lead can be quoted again.
    expect(leadStage({ status: 'quoted', quote_id: null }, { jobId: null, hasVisit: false })).toBe('open')
  })

  it('says Quoted on a row even with an estimate visit on the books', () => {
    expect(leadChip({ status: 'quoted' }, new Date(2026, 9, 10, 9))).toEqual({ label: 'Quoted', tone: 'success' })
  })
})

// flows-sales-12, review 1: the visit a lead shows, and so its gold
// button, does not drop away the moment the visit starts. On site, or the
// day after, the next step is Quote this, never a second visit.
describe('pickLeadVisit', () => {
  const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60000).toISOString()
  const v = (id: string, start: number | null, end: number | null) => ({ id, start_at: start == null ? null : at(start), end_at: end == null ? null : at(end) })

  it('is nothing without a visit', () => {
    expect(pickLeadVisit([], NOW)).toBeNull()
    expect(pickLeadVisit(undefined, NOW)).toBeNull()
    expect(pickLeadVisit(null, NOW)).toBeNull()
    expect(pickLeadVisit([v('bad', null, null), { id: 'x', start_at: 'not a date', end_at: null }], NOW)).toBeNull()
  })

  it('shows a visit ahead as ahead', () => {
    const got = pickLeadVisit([v('a', 2 * 1440, 2 * 1440 + 60)], NOW)
    expect(got?.visit.id).toBe('a')
    expect(got?.when).toBe('ahead')
    expect(got?.at.toISOString()).toBe(at(2 * 1440))
  })

  it('keeps a visit that started and has not ended, as under way', () => {
    expect(pickLeadVisit([v('on-site', -10, 50)], NOW)).toMatchObject({ when: 'now', visit: { id: 'on-site' } })
  })

  it('keeps a visit that is over, as past', () => {
    expect(pickLeadVisit([v('yesterday', -1440, -1380)], NOW)).toMatchObject({ when: 'past', visit: { id: 'yesterday' } })
    // No end time: it ends when it starts.
    expect(pickLeadVisit([v('no-end', -10, null)], NOW)).toMatchObject({ when: 'past' })
    expect(pickLeadVisit([v('bad-end', -10, null)].map((x) => ({ ...x, end_at: 'soon' })), NOW)).toMatchObject({ when: 'past' })
  })

  it('prefers the soonest visit that has not ended, then the latest that has', () => {
    const visits = [v('old', -3 * 1440, -3 * 1440 + 60), v('later', 3 * 1440, 3 * 1440 + 60), v('yesterday', -1440, -1380), v('soon', 1440, 1500)]
    expect(pickLeadVisit(visits, NOW)?.visit.id).toBe('soon')
    expect(pickLeadVisit([...visits, v('on-site', -10, 50)], NOW)?.visit.id).toBe('on-site')
    expect(pickLeadVisit(visits.filter((x) => x.id === 'old' || x.id === 'yesterday'), NOW)?.visit.id).toBe('yesterday')
  })

  it('does not trust a cached value that is not a list', () => {
    expect(pickLeadVisit({ id: 'one', start_at: at(60), end_at: at(120) } as never, NOW)).toBeNull()
  })
})

// flows-sales-18: Capture hands a sentence to New lead. The name and the
// phone number go to their fields, the rest to Notes. When it cannot tell,
// the words stay in Notes: a wrong guess costs more than an empty field.
describe('leadFromText', () => {
  // The number lands in the field the way the app writes a phone number.
  const PHONE = formatPhone('6155550142')

  it('pulls the name and the phone out of the sentence and leaves the rest for Notes', () => {
    expect(leadFromText('Dana Whitfield 615 555 0142 wants her driveway replaced')).toEqual({
      name: 'Dana Whitfield', phone: PHONE, notes: 'wants her driveway replaced'
    })
  })

  it('reads the usual ways a number is written or dictated', () => {
    for (const number of ['615-555-0142', '(615) 555-0142', '6155550142', '615.555.0142', '+1 615 555 0142', '1-615-555-0142', '+16155550142']) {
      const got = leadFromText(`Dana Whitfield ${number} wants a patio`)
      expect(got).toEqual({ name: 'Dana Whitfield', phone: formatPhone(number), notes: 'wants a patio' })
      expect(got.phone.replace(/\D/g, '')).toMatch(/^1?6155550142$/)
    }
  })

  it('drops the joining words and marks between the name, the number and the rest', () => {
    const want = { name: 'Dana Whitfield', phone: PHONE, notes: 'wants her driveway replaced.' }
    expect(leadFromText('Dana Whitfield, 615-555-0142, wants her driveway replaced.')).toEqual(want)
    expect(leadFromText('Dana Whitfield at 615 555 0142. wants her driveway replaced.')).toEqual(want)
    expect(leadFromText('Dana Whitfield, her number is 615 555 0142, wants her driveway replaced.')).toEqual(want)
    expect(leadFromText('New lead: Dana Whitfield (615) 555-0142 wants her driveway replaced.')).toEqual(want)
    expect(leadFromText('  Dana Whitfield 615 555 0142  ')).toEqual({ name: 'Dana Whitfield', phone: PHONE, notes: '' })
  })

  it('takes a first name alone, a title, and a family name with a particle', () => {
    expect(leadFromText('Mike 6155550142 needs a patio').name).toBe('Mike')
    expect(leadFromText('Mrs. O\'Neal-Reyes 615 555 0142').name).toBe('Mrs. O\'Neal-Reyes')
    expect(leadFromText('Ana de la Cruz 615 555 0142 fence').name).toBe('Ana de la Cruz')
  })

  it('keeps the whole sentence in Notes when the words before the number are not plainly a name', () => {
    for (const text of [
      'call Dana back at 615 555 0142 about the driveway',
      'Need a quote for a driveway 615 555 0142',
      'dana whitfield 6155550142 driveway',
      'Driveway 615 555 0142 cracked near the garage',
      'Dana Whitfield from the church on Mill Creek Road is at 615 555 0142',
      '615 555 0142 Dana Whitfield wants a patio'
    ]) {
      expect(leadFromText(text)).toEqual({ name: '', phone: PHONE, notes: text })
    }
  })

  // Review 1: a day, a month, a lead source or a shouted word before the
  // number was taken as the name, and the words before it were lost.
  it('does not take a day, a month, a lead source or an all caps word for a name', () => {
    for (const text of [
      'Called Monday 615-555-0142 about a slab',
      'Tuesday 615 555 0142 wants a patio',
      'Sat 615 555 0142 patio',
      'Today 615 555 0142 wants a patio',
      'Called Tomorrow 615 555 0142',
      'Yesterday 615 555 0142 driveway',
      'March 615 555 0142 slab',
      'Oct 615 555 0142 slab',
      'May 615 555 0142 patio',
      'Facebook 615 555 0142 patio',
      'Google 615 555 0142 driveway',
      'Google Ads lead 615 555 0142 driveway',
      'Yelp 615 555 0142',
      'Nextdoor 615 555 0142 fence',
      'Website 615 555 0142',
      'Referral 615 555 0142',
      'Instagram 615 555 0142 patio',
      'Dana Whitfield Facebook 615 555 0142 patio',
      'ASAP 6155550142 patio',
      'DANA WHITFIELD 615 555 0142 patio',
      'Dana URGENT 615 555 0142'
    ]) {
      expect(leadFromText(text)).toEqual({ name: '', phone: PHONE, notes: text })
    }
  })

  it('still takes a first name that is also a month when a family name follows, and short initials', () => {
    expect(leadFromText('April Jones 615 555 0142 patio').name).toBe('April Jones')
    expect(leadFromText('June Carter 615 555 0142 patio').name).toBe('June Carter')
    expect(leadFromText('Jan van der Berg 615 555 0142 slab').name).toBe('Jan van der Berg')
    expect(leadFromText('J.R. Ewing 615 555 0142').name).toBe('J.R. Ewing')
  })

  it('leaves everything in Notes when there is no phone number', () => {
    for (const text of [
      'Dana Whitfield wants her driveway replaced',
      'Dana Whitfield 555 0142',
      '412 Burkitt Station Rd, 1200 square feet, by 10/15/2026, about $12,500',
      'Invoice 61555501423 was short'
    ]) {
      expect(leadFromText(text)).toEqual({ name: '', phone: '', notes: text })
    }
    expect(leadFromText('   ')).toEqual({ name: '', phone: '', notes: '' })
  })
})

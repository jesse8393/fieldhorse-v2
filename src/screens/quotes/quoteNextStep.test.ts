import { describe, expect, it } from 'vitest'
import { changedSinceSent, expiredLine, isQuoteExpired, quoteNextStep, requestLine, textLinkHref, waitingLine } from './quoteNextStep.ts'

const HOUR = 3600e3
const SENT = Date.parse('2026-12-01T15:00:00Z')
const at = (ms: number) => new Date(ms).toISOString()

const step = (over: Partial<Parameters<typeof quoteNextStep>[0]> = {}) =>
  quoteNextStep({ status: 'draft', expired: false, jobId: null, sentAt: null, changedSinceSent: false, ...over })

describe('quoteNextStep: the one next step for each status', () => {
  it('a draft leads with Send for approval', () => {
    expect(step()).toMatchObject({ state: 'draft', primary: { action: 'send', label: 'Send for approval' }, quiet: null, canGoOut: true })
    expect(step().primary?.confirm).toBeUndefined()
  })

  it('a sent quote has no gold send: Send again is quiet and asks for a second tap', () => {
    for (const status of ['sent', 'viewed', 'Sent']) {
      const next = step({ status, sentAt: at(SENT) })
      expect(next.state).toBe('sent')
      expect(next.primary).toBeNull()
      expect(next.quiet).toEqual({ action: 'send', label: 'Send again', confirm: 'Tap again to send it again' })
    }
  })

  it('a sent quote that changed since leads with Send again, one tap', () => {
    const next = step({ status: 'sent', sentAt: at(SENT), changedSinceSent: true })
    expect(next.state).toBe('changed')
    expect(next.primary).toEqual({ action: 'send', label: 'Send again' })
    expect(next.quiet).toBeNull()
  })

  it('changes requested leads with sending the revision', () => {
    const next = step({ status: 'changes_requested', sentAt: at(SENT) })
    expect(next.state).toBe('changes_requested')
    expect(next.primary).toEqual({ action: 'send', label: 'Send the revision' })
  })

  it('an approved quote leads with Make this a job, and Send again steps back', () => {
    const next = step({ status: 'approved', sentAt: at(SENT) })
    expect(next.state).toBe('approved')
    expect(next.primary).toEqual({ action: 'make_job', label: 'Make this a job' })
    expect(next.quiet).toMatchObject({ action: 'send', label: 'Send again', confirm: 'Tap again to send it again' })
  })

  it('a quote that became a job leads with Open the job, whatever its status', () => {
    for (const status of ['draft', 'sent', 'approved', 'changes_requested']) {
      const next = step({ status, jobId: 'job-1', sentAt: status === 'draft' ? null : at(SENT) })
      expect(next.state).toBe('job')
      expect(next.primary).toEqual({ action: 'open_job', label: 'Open the job' })
    }
    // Never sent: the quiet action is a first send, with nothing to confirm.
    expect(step({ status: 'draft', jobId: 'job-1' }).quiet).toEqual({ action: 'send', label: 'Send for approval' })
    expect(step({ status: 'approved', jobId: 'job-1', sentAt: at(SENT) }).quiet?.confirm).toBe('Tap again to send it again')
  })

  it('an expired quote cannot go out: it leads with a new date', () => {
    for (const status of ['draft', 'sent', 'viewed']) {
      const next = step({ status, expired: true, sentAt: at(SENT), changedSinceSent: true })
      expect(next).toEqual({ state: 'expired', primary: { action: 'set_date', label: 'Set a new date' }, quiet: null, canGoOut: false })
    }
  })

  it('an approved quote is never treated as expired', () => {
    expect(step({ status: 'approved', expired: true }).state).toBe('approved')
  })

  // flows-sales-m2: a revision sent past the date reaches a customer page
  // that says expired and cannot be approved, so the date comes first.
  it('a change request past its date leads with a new date, not the revision', () => {
    expect(step({ status: 'changes_requested', expired: true, sentAt: at(SENT) })).toEqual({
      state: 'expired', primary: { action: 'set_date', label: 'Set a new date' }, quiet: null, canGoOut: false
    })
  })

  it('a lost or rejected quote sends nothing until it is reopened', () => {
    for (const status of ['lost', 'rejected']) {
      const next = step({ status })
      expect(next.state).toBe('closed')
      expect(next.canGoOut).toBe(false)
    }
  })
})

describe('changedSinceSent', () => {
  const quote = (over: Record<string, unknown> = {}) => ({ status: 'sent', sent_at: at(SENT), updated_at: at(SENT + 400), ...over })
  const line = (ms: number, created = SENT - 5 * HOUR) => ({ created_at: at(created), updated_at: at(ms) })

  it('is false right after a send, though the send itself moved updated_at', () => {
    expect(changedSinceSent(quote(), [line(SENT - HOUR)])).toBe(false)
    // The send write lands a few seconds after the time it records.
    expect(changedSinceSent(quote({ updated_at: at(SENT + 9_000) }), [line(SENT - HOUR)])).toBe(false)
  })

  it('is true when a line was edited or added after the send', () => {
    expect(changedSinceSent(quote(), [line(SENT - HOUR), line(SENT + 60_000)])).toBe(true)
    expect(changedSinceSent(quote(), [line(SENT + 5_000, SENT + 5_000)])).toBe(true)
  })

  it('is true when the terms, the title, the date or a deleted line moved the quote after the send', () => {
    expect(changedSinceSent(quote({ updated_at: at(SENT + 2 * HOUR) }), [line(SENT - HOUR)])).toBe(true)
  })

  it('only reads a quote that is out with the customer', () => {
    for (const status of ['draft', 'approved', 'changes_requested', 'lost']) {
      expect(changedSinceSent(quote({ status, updated_at: at(SENT + 2 * HOUR) }), [line(SENT + HOUR)])).toBe(false)
    }
    expect(changedSinceSent(quote({ sent_at: null, updated_at: at(SENT + 2 * HOUR) }), [])).toBe(false)
  })

  it('ignores lines that are still saving and have no time yet', () => {
    expect(changedSinceSent(quote(), [{ created_at: null, updated_at: undefined }])).toBe(false)
  })
})

describe('waitingLine', () => {
  // A minute later, so the two fall on one day in any time zone that matters.
  const now = SENT + 60_000
  it('says when it was sent and who it waits on', () => {
    expect(waitingLine({ sentAt: at(SENT), who: 'Dana', now })).toBe('Sent today. Waiting on Dana.')
    expect(waitingLine({ sentAt: at(SENT), who: 'Dana', sentTo: 'dana@whitfield.example', now })).toBe('Sent today to dana@whitfield.example. Waiting on Dana.')
    expect(waitingLine({ sentAt: at(SENT - 24 * HOUR), who: 'customer', now })).toBe('Sent yesterday. Waiting on the customer.')
  })
  it('still reads when the time is missing', () => {
    expect(waitingLine({ sentAt: null, who: 'Dana', now })).toBe('Sent. Waiting on Dana.')
  })
})

describe('requestLine', () => {
  it('leads with what the customer asked, in their words', () => {
    expect(requestLine({ who: 'Dana', note: ' Please separate the cabinet allowance. ' })).toBe('Dana asked for changes: Please separate the cabinet allowance.')
  })
  it('says what to do when no words came with the request', () => {
    expect(requestLine({ who: 'Dana', note: null })).toBe('Dana asked for changes. Update the quote, then send the revision.')
    expect(requestLine({ who: 'customer', note: '  ' })).toBe('The customer asked for changes. Update the quote, then send the revision.')
  })
})

describe('expiredLine', () => {
  const expires = '2026-11-30T23:59:59'
  it('says again only for a quote that went out before', () => {
    expect(expiredLine({ expiresAt: expires, sentAt: at(SENT) })).toBe('Expired Nov 30. Set a new date before it goes out again.')
    expect(expiredLine({ expiresAt: expires, sentAt: null })).toBe('Expired Nov 30. Set a new date before it goes out.')
  })
  it('after a change request, says to set the date and then send the revision', () => {
    expect(expiredLine({ expiresAt: expires, sentAt: at(SENT), revision: true })).toBe('The date passed Nov 30. Set a new date, then send the revision.')
  })
})

describe('isQuoteExpired', () => {
  const past = at(SENT - 2 * 24 * HOUR)
  it('counts a passed date for every status still open to a yes', () => {
    for (const status of ['draft', 'sent', 'viewed', 'changes_requested']) expect(isQuoteExpired({ status, expires_at: past }, SENT)).toBe(true)
  })
  it('never for a quote already decided, or with a date ahead or none', () => {
    for (const status of ['approved', 'lost', 'rejected']) expect(isQuoteExpired({ status, expires_at: past }, SENT)).toBe(false)
    expect(isQuoteExpired({ status: 'sent', expires_at: at(SENT + HOUR) }, SENT)).toBe(false)
    expect(isQuoteExpired({ status: 'sent', expires_at: null }, SENT)).toBe(false)
  })
})

describe('textLinkHref', () => {
  it('opens Messages to the phone on file with the customer link in the body', () => {
    const href = textLinkHref({ phone: '(615) 555-0142', url: 'https://app.example/p/abc123', who: 'Dana', company: 'Parker Construction', title: 'Driveway replacement' })
    expect(href.startsWith('sms:6155550142?body=')).toBe(true)
    // The link reads as a link inside the address, and nothing breaks out of the body.
    expect(href).toContain('https://app.example/p/abc123')
    expect(href.split('?body=')[1]).not.toMatch(/[\s&#?]/)
    const body = decodeURIComponent(href.split('?body=')[1])
    expect(body).toContain('https://app.example/p/abc123')
    expect(body).toContain('Dana')
    expect(body).toContain('Parker Construction')
    expect(body).not.toMatch(/[—–!]/)
  })
  it('keeps a leading plus and gives nothing without a number', () => {
    expect(textLinkHref({ phone: '+1 615 555 0142', url: 'https://x/p/t', who: 'Dana' }).startsWith('sms:+16155550142?body=')).toBe(true)
    expect(textLinkHref({ phone: ' ', url: 'https://x/p/t', who: 'Dana' })).toBe('')
    expect(textLinkHref({ phone: null, url: 'https://x/p/t', who: 'Dana' })).toBe('')
  })
})

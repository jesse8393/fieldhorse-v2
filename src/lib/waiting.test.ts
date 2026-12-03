import { beforeEach, describe, expect, it, vi } from 'vitest'

// The "Waits for you" data (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md,
// Task 9). Supabase is a stand in that records every call and answers from
// a queue, so these checks see the exact table reads and function calls.

type Call = [string, ...unknown[]]
type Answer = { data: unknown; error: unknown }
const answers: Answer[] = []
const reads: Call[][] = []
const rpcs: Array<{ name: string; args: Record<string, unknown> }> = []

function builder(): unknown {
  const calls: Call[] = []
  reads.push(calls)
  const answer = answers.shift() ?? { data: null, error: null }
  const proxy: unknown = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(answer).then(resolve, reject)
      }
      return (...args: unknown[]) => {
        calls.push([String(prop), ...args])
        return proxy
      }
    }
  })
  return proxy
}

vi.mock('./supabase.ts', () => ({
  supabase: {
    from: (table: string) => {
      const b = builder()
      reads[reads.length - 1].push(['from', table])
      return b
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args })
      return Promise.resolve(answers.shift() ?? { data: null, error: null })
    }
  }
}))

const {
  agentsOn,
  bookingPassed,
  callName,
  callNeedingOutcome,
  callOutcomeNote,
  failureLine,
  holdReasonLine,
  loadClientCalls,
  outcomeHint,
  ownerNameWords,
  sendBlock,
  sendBlockLine,
  sendTextOnly,
  loadWaiting,
  refusedBookingView,
  bookingView,
  send,
  setCallOutcome,
  skip,
  takeOver,
  townFromAddress,
  WaitingError
} = await import('./waiting.ts')

beforeEach(() => {
  answers.length = 0
  reads.length = 0
  rpcs.length = 0
})

const calls = (index: number, method: string) => reads[index].filter((c) => c[0] === method)

/** A rejection's message and flags, so a test can check what the screen will say. */
async function failure(promise: Promise<unknown>) {
  try {
    await promise
  } catch (e) {
    return { message: (e as Error).message, gone: (e as InstanceType<typeof WaitingError>).gone, isWaitingError: e instanceof WaitingError }
  }
  throw new Error('expected a failure')
}

const pgError = (code: string, message: string) => ({ code, message, details: null, hint: null })

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

const draftRun = {
  id: 'run-draft',
  client_id: 'cl-maple',
  conversation_id: 'conv-maple',
  proposal: {
    body: 'Thanks Dana. Would Wednesday at 10 work for a quick call with a Parker representative?',
    channel: 'sms',
    actions: [],
    refused_booking: { booking_type_key: 'phone_call', start: '2026-12-02T16:00:00Z', reason: 'time not offered' }
  },
  error: 'time not offered',
  created_at: '2026-12-01T15:10:00Z',
  fh_agents: { name: 'Lead qualifier' },
  fh_clients: { name: 'Dana Whitfield', company_name: null, address: '418 Kingwood Dr, Murfreesboro, TN 37130' }
}

const bookingRun = {
  id: 'run-book',
  client_id: 'cl-oak',
  conversation_id: null,
  proposal: {
    body: 'Perfect, that works.',
    channel: 'sms',
    actions: [{ type: 'book', booking_type_key: 'phone_call', start: '2026-12-03T14:30:00-06:00' }, { type: 'add_tag', tag: 'qualified' }]
  },
  error: 'daily agent text ceiling reached',
  created_at: '2026-12-01T16:40:00Z',
  fh_agents: { name: 'Lead qualifier' },
  fh_clients: { name: '', company_name: 'Oak Hollow Properties', address: null }
}

const escalationRun = {
  id: 'run-esc',
  client_id: 'cl-reyes',
  conversation_id: 'conv-reyes',
  proposal: { escalate: 'Asked whether insurance covers the hail damage.', actions: [{ type: 'add_tag', tag: 'needs_owner' }] },
  error: null,
  created_at: '2026-12-01T17:05:00Z',
  fh_agents: null,
  fh_clients: { name: 'Marisol Reyes', company_name: null, address: '77 Old Fort Pkwy, Smyrna' }
}

describe('loadWaiting', () => {
  it('reads the proposed runs of the company, newest first, with the agent and the client', async () => {
    answers.push({ data: [draftRun, escalationRun, bookingRun], error: null })
    await loadWaiting('org-parker')
    expect(calls(0, 'from')).toEqual([['from', 'fh_agent_runs']])
    expect(calls(0, 'eq')).toEqual([['eq', 'org_id', 'org-parker'], ['eq', 'status', 'proposed']])
    expect(calls(0, 'order')).toEqual([['order', 'created_at', { ascending: false }]])
    const select = String(calls(0, 'select')[0][1])
    expect(select).toContain('fh_agents(name)')
    expect(select).toContain('fh_clients(name, company_name, address)')
    expect(select).toContain('error')
  })

  it('maps a proposed draft with its hold reason and the booking it refused', async () => {
    answers.push({ data: [draftRun], error: null })
    const [item] = await loadWaiting('org-parker')
    expect(item).toEqual({
      runId: 'run-draft',
      clientId: 'cl-maple',
      clientName: 'Dana Whitfield',
      town: 'Murfreesboro',
      agentName: 'Lead qualifier',
      kind: 'draft',
      body: 'Thanks Dana. Would Wednesday at 10 work for a quick call with a Parker representative?',
      summary: null,
      holdReason: 'time not offered',
      refusedBooking: { bookingTypeKey: 'phone_call', start: '2026-12-02T16:00:00Z', reason: 'time not offered' },
      createdAt: '2026-12-01T15:10:00Z',
      conversationId: 'conv-maple',
      channel: 'sms',
      subject: null,
      booking: null
    })
  })

  it('maps an escalation: the summary, no body, no hold reason', async () => {
    answers.push({ data: [escalationRun], error: null })
    const [item] = await loadWaiting('org-parker')
    expect(item).toMatchObject({
      runId: 'run-esc',
      kind: 'escalation',
      body: null,
      summary: 'Asked whether insurance covers the hail damage.',
      holdReason: null,
      refusedBooking: null,
      booking: null,
      agentName: 'Agent',
      town: 'Smyrna'
    })
  })

  it('keeps the booking a draft would make, and names a company client by its company', async () => {
    answers.push({ data: [bookingRun], error: null })
    const [item] = await loadWaiting('org-parker')
    expect(item).toMatchObject({
      kind: 'draft',
      clientName: 'Oak Hollow Properties',
      town: null,
      holdReason: 'daily agent text ceiling reached',
      booking: { bookingTypeKey: 'phone_call', start: '2026-12-03T14:30:00-06:00' },
      refusedBooking: null
    })
  })

  it('treats a run that only books a time as something to approve', async () => {
    answers.push({ data: [{ ...bookingRun, proposal: { actions: [{ type: 'book', booking_type_key: 'phone_call', start: '2026-12-03T14:30:00-06:00' }] } }], error: null })
    const [item] = await loadWaiting('org-parker')
    expect(item.kind).toBe('draft')
    expect(item.body).toBeNull()
  })

  it('treats a run with only a refused booking as one that needs you', async () => {
    answers.push({ data: [{ ...draftRun, proposal: { actions: [], refused_booking: draftRun.proposal.refused_booking } }], error: null })
    const [item] = await loadWaiting('org-parker')
    expect(item.kind).toBe('escalation')
    expect(item.refusedBooking).toEqual({ bookingTypeKey: 'phone_call', start: '2026-12-02T16:00:00Z', reason: 'time not offered' })
  })

  it('puts the newest first whatever order the rows come in, and leaves out runs with no client', async () => {
    answers.push({ data: [draftRun, { ...escalationRun, client_id: null }, bookingRun], error: null })
    const items = await loadWaiting('org-parker')
    expect(items.map((i) => i.runId)).toEqual(['run-book', 'run-draft'])
  })

  it('fails when the read fails, so the screen can offer Try again', async () => {
    answers.push({ data: null, error: pgError('PGRST000', 'connection lost') })
    await expect(loadWaiting('org-parker')).rejects.toBeTruthy()
  })
})

describe('townFromAddress', () => {
  it('takes the town out of an address', () => {
    expect(townFromAddress('418 Kingwood Dr, Murfreesboro, TN 37130')).toBe('Murfreesboro')
    expect(townFromAddress('418 Kingwood Dr\nLa Vergne, TN')).toBe('La Vergne')
    expect(townFromAddress('77 Old Fort Pkwy, Smyrna')).toBe('Smyrna')
    expect(townFromAddress('Eagleville, TN 37060')).toBe('Eagleville')
    expect(townFromAddress('Cookeville')).toBe('Cookeville')
  })

  it('says nothing when there is no town to read', () => {
    expect(townFromAddress(null)).toBeNull()
    expect(townFromAddress('')).toBeNull()
    expect(townFromAddress('418 Kingwood Dr')).toBeNull()
    expect(townFromAddress('418 Kingwood Dr, TN 37130')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Why it waits, in plain words
// ---------------------------------------------------------------------------

describe('holdReasonLine', () => {
  it('turns each reason the worker holds a draft for into a short line', () => {
    expect(holdReasonLine('time not offered', 'draft')).toBe('It tried to book a time it never offered.')
    expect(holdReasonLine('message confirms a time that was not booked', 'draft')).toBe('The text promises a time nobody booked.')
    expect(holdReasonLine('daily agent text ceiling reached', 'draft')).toBe('This customer hit the daily limit on agent texts.')
    expect(holdReasonLine('daily agent message cap reached', 'draft')).toBe('This customer hit the daily limit on texts agents start.')
    expect(holdReasonLine('draft names the owner', 'draft')).toBe('The draft uses your name. Customers should never see it.')
    expect(holdReasonLine('owner is handling this client', 'draft')).toBe('You took this customer over.')
    expect(holdReasonLine('conversation too long to check', 'draft')).toBe('The conversation was too long to check for words like lawyer or insurance.')
    expect(holdReasonLine('escalation keyword in a client message', 'draft')).toBe('They mentioned something like a lawyer, insurance or a complaint.')
    expect(holdReasonLine('agent requested owner review', 'draft')).toBe('The agent asked you to look first.')
    expect(holdReasonLine('draft mentions a dollar amount', 'draft')).toBe('The draft mentions a dollar amount.')
    expect(holdReasonLine('draft has a dash', 'draft')).toBe('The draft has a dash the agent could not rewrite.')
    expect(holdReasonLine('draft says general contractor', 'draft')).toBe('The draft calls Parker something other than a construction company.')
  })

  it('reads the reasons that carry a detail after a colon', () => {
    expect(holdReasonLine('booking failed: the client has no phone number to book with', 'draft'))
      .toBe('The booking did not go through. This customer has no phone number.')
    expect(holdReasonLine('not sent: the client already has an upcoming phone_call booked for Wednesday December 2 at 10:00 AM', 'draft'))
      .toBe('It could not send. They already have a phone call booked for Wednesday December 2 at 10:00 am.')
    expect(holdReasonLine('not sent: the owner is handling this client', 'draft')).toBe('It could not send. You took this customer over.')
    expect(holdReasonLine('not sent: slot no longer available', 'draft')).toBe('It could not send. That time is no longer open.')
    expect(holdReasonLine('not sent: Customer context is not available.', 'draft')).toBe('It could not send. This customer is no longer on file in this company.')
    expect(holdReasonLine('not sent: agents can book only phone_call or free_estimate, not site_walk', 'draft')).toBe('It could not send. Agents can book only a phone call or an estimate visit.')
    // A detail it does not know is never shown raw.
    expect(holdReasonLine('not sent: duplicate key value violates unique constraint "x_idx"', 'draft')).toBe('It could not send.')
    expect(holdReasonLine('booking failed: something odd', 'draft')).toBe('The booking did not go through.')
  })

  it('says why a draft with no reason waits, and never shows a raw reason', () => {
    expect(holdReasonLine(null, 'draft')).toBe('This agent waits for your OK before it sends.')
    expect(holdReasonLine(null, 'escalation')).toBe('The agent handed this one to you.')
    expect(holdReasonLine('some_new_reason', 'draft')).toBe('Held for a check before sending.')
  })

  it('never uses a dash or the owner name', () => {
    const reasons = ['time not offered', 'message confirms a time that was not booked', 'daily agent text ceiling reached', 'draft names the owner',
      'owner is handling this client', 'conversation too long to check', 'booking failed: x', 'not sent: y', null]
    for (const r of reasons) {
      const line = holdReasonLine(r, 'draft')
      expect(line).not.toMatch(/[-‐-―]/)
      expect(line).not.toMatch(/jesse/i)
    }
  })
})

describe('refused and proposed bookings', () => {
  it('shows the type, the Central time the agent tried, and why', () => {
    expect(refusedBookingView({ bookingTypeKey: 'phone_call', start: '2026-12-02T16:00:00Z', reason: 'time not offered' })).toEqual({
      what: 'Phone call',
      when: 'Wed, Dec 2 at 10:00 am',
      why: 'That time was never offered, so nothing was booked.'
    })
    expect(refusedBookingView({ bookingTypeKey: 'free_estimate', start: '2026-12-04T09:30:00-06:00', reason: 'time not offered' })).toMatchObject({
      what: 'Estimate visit',
      when: 'Fri, Dec 4 at 9:30 am'
    })
  })

  it('shows a time it cannot read as the agent wrote it', () => {
    expect(refusedBookingView({ bookingTypeKey: 'phone_call', start: 'tomorrow at 3', reason: 'time not offered' })).toEqual({
      what: 'Phone call',
      when: '"tomorrow at 3"',
      why: 'That time was never offered, so nothing was booked.'
    })
    // No offset: the worker never takes it, and neither does this screen.
    expect(refusedBookingView({ bookingTypeKey: 'phone_call', start: '2026-12-02T10:00:00', reason: 'something else' })).toEqual({
      what: 'Phone call',
      when: '"2026-12-02T10:00:00"',
      why: 'It was not booked.'
    })
  })

  it('shows what Send will book', () => {
    expect(bookingView({ bookingTypeKey: 'phone_call', start: '2026-12-03T14:30:00-06:00' })).toEqual({ what: 'Phone call', when: 'Thu, Dec 3 at 2:30 pm' })
  })
})

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

describe('send', () => {
  it('approves the draft with the text as edited', async () => {
    answers.push({ data: 'msg-1', error: null })
    await expect(send('run-draft', '  Wednesday at 10 works. Talk soon!  ')).resolves.toBe('msg-1')
    expect(rpcs).toEqual([{ name: 'fh_agent_run_approve', args: { p_agent_run_id: 'run-draft', p_body: 'Wednesday at 10 works. Talk soon!' } }])
  })

  it('approves a booking with no text without sending any words', async () => {
    answers.push({ data: null, error: null })
    await send('run-book', null)
    expect(rpcs).toEqual([{ name: 'fh_agent_run_approve', args: { p_agent_run_id: 'run-book' } }])
  })

  it('refuses an emptied draft without calling anything, so the old words never go out', async () => {
    const f = await failure(send('run-draft', '   '))
    expect(f.message).toBe('Write the text before sending.')
    expect(rpcs).toEqual([])
  })

  it('shows a plain line when the role may not approve (42501), instead of crashing', async () => {
    answers.push({ data: null, error: pgError('42501', 'not allowed') })
    const f = await failure(send('run-draft', 'Hello'))
    expect(f).toEqual({ message: 'Only an owner, admin or manager can send this.', gone: false, isWaitingError: true })
  })

  it('says a draft someone already handled is gone', async () => {
    answers.push({ data: null, error: pgError('P0001', 'agent run is executed') })
    expect(await failure(send('run-draft', 'Hello'))).toMatchObject({ message: 'This one was already handled.', gone: true })
    answers.push({ data: null, error: pgError('P0001', 'agent run not found') })
    expect(await failure(send('run-draft', 'Hello'))).toMatchObject({ gone: true })
  })

  it('says why a booking in the draft was refused', async () => {
    answers.push({ data: null, error: pgError('55000', 'the client already has an upcoming phone_call booked for Wednesday December 2 at 10:00 AM') })
    expect((await failure(send('run-book', null))).message)
      .toBe('Nothing was sent. They already have a phone call booked for Wednesday December 2 at 10:00 am.')
    answers.push({ data: null, error: pgError('22023', 'the client has no phone number to book with') })
    expect((await failure(send('run-book', null))).message).toBe('Nothing was sent. This customer has no phone number.')
  })

  it('says a time that is gone is no longer open, and marks it so the screen can offer the text alone', async () => {
    answers.push({ data: null, error: pgError('23505', 'slot no longer available') })
    const f = await failure(send('run-book', 'Thursday at 2:30 works.'))
    expect(f.message).toBe('Nothing was sent. That time is no longer open.')
    answers.push({ data: null, error: pgError('23505', 'slot no longer available') })
    try { await send('run-book', 'x') } catch (e) { expect((e as InstanceType<typeof WaitingError>).slotGone).toBe(true) }
  })

  it('names the owner, admin or manager rule only for the bare not allowed', async () => {
    answers.push({ data: null, error: pgError('42501', 'Customer context is not available.') })
    expect((await failure(send('run-draft', 'Hello'))).message).toBe('Nothing was sent. This customer is no longer on file in this company.')
    answers.push({ data: null, error: pgError('42501', 'something else entirely') })
    expect((await failure(send('run-draft', 'Hello'))).message).toBe('Nothing was sent. Try again, or skip it.')
  })

  it('says plainly when the draft books a kind of visit agents cannot book', async () => {
    answers.push({ data: null, error: pgError('22023', 'agents can book only phone_call or free_estimate, not site_walk') })
    expect((await failure(send('run-book', null))).message).toBe('Nothing was sent. Agents can book only a phone call or an estimate visit.')
    answers.push({ data: null, error: pgError('22023', 'booking start 2026-12-02T10:00:00 has no time zone offset') })
    expect((await failure(send('run-book', null))).message).toBe('Nothing was sent. The booking time in it was not valid.')
  })

  it('says nothing was sent for any error with a code, and could not confirm only without one', async () => {
    answers.push({ data: null, error: pgError('XX000', 'boom') })
    expect((await failure(send('run-draft', 'Hello'))).message).toBe('Nothing was sent. Try again, or skip it.')
    answers.push({ data: null, error: pgError('57014', 'canceling statement due to statement timeout') })
    expect((await failure(send('run-draft', 'Hello'))).message).toBe('Nothing was sent. Try again, or skip it.')
    answers.push({ data: null, error: { message: 'Failed to fetch' } })
    expect((await failure(send('run-draft', 'Hello'))).message).toBe("We couldn't confirm this went out. Check the conversation before sending again.")
  })
})

describe('sendTextOnly', () => {
  const item = { runId: 'run-book', clientId: 'cl-oak', channel: 'sms', subject: null }

  it('sends the edited text as the owner, then turns the run down, so nothing is booked', async () => {
    answers.push({ data: 'msg-9', error: null })
    answers.push({ data: null, error: null })
    await expect(sendTextOnly(item, ' Friday works better? ')).resolves.toBe('msg-9')
    expect(rpcs).toEqual([
      { name: 'fh_send_message', args: { p_body: 'Friday works better?', p_channel: 'sms', p_client_id: 'cl-oak' } },
      { name: 'fh_agent_run_reject', args: { p_agent_run_id: 'run-book', p_reason: 'sent_without_booking' } }
    ])
  })

  it('never sends an empty text', async () => {
    expect((await failure(sendTextOnly(item, '  '))).message).toBe('Write the text before sending.')
    expect(rpcs).toEqual([])
  })

  it('leaves the run alone when the text did not go', async () => {
    answers.push({ data: null, error: pgError('42501', 'not allowed') })
    expect((await failure(sendTextOnly(item, 'Hi'))).message).toBe('Only an owner, admin or manager can send this.')
    expect(rpcs.map((r) => r.name)).toEqual(['fh_send_message'])
  })
})

describe('failureLine', () => {
  it('shows our own sentence for a WaitingError and a plain one for anything else', () => {
    expect(failureLine(new WaitingError('Only an owner, admin or manager can send this.'), 'Could not send.')).toBe('Only an owner, admin or manager can send this.')
    const line = failureLine(new Error('duplicate key value violates unique constraint "fh_x"'), 'Could not send.')
    expect(line).not.toMatch(/duplicate key|constraint/)
  })
})

describe('skip', () => {
  it('rejects the run', async () => {
    await skip('run-esc')
    expect(rpcs).toEqual([{ name: 'fh_agent_run_reject', args: { p_agent_run_id: 'run-esc', p_reason: 'skipped' } }])
  })

  it('words a failure plainly', async () => {
    answers.push({ data: null, error: pgError('XX000', 'boom') })
    expect((await failure(skip('run-esc'))).message).toBe('Could not skip this. Try again.')
  })

  it('lifts needs_owner after skipping an escalation, so the agents carry on', async () => {
    answers.push({ data: null, error: null })
    answers.push({ data: true, error: null })
    await expect(skip('run-esc', { resume: { orgId: 'org-parker', clientId: 'cl-reyes' } })).resolves.toEqual({ resumed: true })
    expect(rpcs).toEqual([
      { name: 'fh_agent_run_reject', args: { p_agent_run_id: 'run-esc', p_reason: 'skipped' } },
      { name: 'fh_tag_remove', args: { p_org_id: 'org-parker', p_client_id: 'cl-reyes', p_tag: 'needs_owner' } }
    ])
  })

  it('still counts as skipped when the tag could not be lifted', async () => {
    answers.push({ data: null, error: null })
    answers.push({ data: null, error: pgError('XX000', 'boom') })
    await expect(skip('run-esc', { resume: { orgId: 'org-parker', clientId: 'cl-reyes' } })).resolves.toEqual({ resumed: false })
  })
})

describe('takeOver', () => {
  it('calls fh_owner_takeover for the client in the company', async () => {
    await takeOver('cl-maple', 'org-parker')
    expect(rpcs).toEqual([{ name: 'fh_owner_takeover', args: { p_org_id: 'org-parker', p_client_id: 'cl-maple', p_source: 'app_button' } }])
  })

  it('reads the client company first when it is not given', async () => {
    answers.push({ data: { org_id: 'org-parker' }, error: null })
    await takeOver('cl-maple')
    expect(calls(0, 'from')).toEqual([['from', 'fh_clients']])
    expect(calls(0, 'eq')).toEqual([['eq', 'id', 'cl-maple']])
    expect(rpcs).toEqual([{ name: 'fh_owner_takeover', args: { p_org_id: 'org-parker', p_client_id: 'cl-maple', p_source: 'app_button' } }])
  })

  it('words a refused role plainly', async () => {
    answers.push({ data: null, error: pgError('42501', 'not allowed') })
    expect((await failure(takeOver('cl-maple', 'org-parker'))).message).toBe('Only an owner, admin or manager can take over a customer.')
  })
})

describe('setCallOutcome', () => {
  it('records the outcome and reads the quote path back', async () => {
    answers.push({ data: { ok: true, outcome: 'quote_no_visit', already: false, needs_owner: false, quote_path: '/quotes/new?lead=lead-9' }, error: null })
    await expect(setCallOutcome('appt-1', 'quote_no_visit')).resolves.toEqual({ quotePath: '/quotes/new?lead=lead-9', needsOwner: false, already: false })
    expect(rpcs).toEqual([{ name: 'fh_call_outcome', args: { p_appointment_id: 'appt-1', p_outcome: 'quote_no_visit' } }])
  })

  it('says when no agent will follow up', async () => {
    answers.push({ data: { ok: true, outcome: 'book_visit', already: false, needs_owner: true }, error: null })
    await expect(setCallOutcome('appt-1', 'book_visit')).resolves.toEqual({ needsOwner: true, already: false })
  })

  it('says when the outcome was already recorded', async () => {
    answers.push({ data: { ok: true, outcome: 'not_fit', already: true, needs_owner: false, agent_run_id: 'run-1' }, error: null })
    await expect(setCallOutcome('appt-1', 'not_fit')).resolves.toEqual({ needsOwner: false, already: true })
  })

  it('names the earlier outcome when a different one was recorded', async () => {
    answers.push({ data: null, error: pgError('55000', 'this call already has an outcome: book_visit') })
    expect((await failure(setCallOutcome('appt-1', 'not_fit'))).message).toBe('This call is already marked Book a visit.')
  })

  it('words a refused role plainly', async () => {
    answers.push({ data: null, error: pgError('42501', 'not allowed') })
    expect((await failure(setCallOutcome('appt-1', 'not_fit'))).message).toBe('Only an owner, admin or manager can record how a call went.')
  })
})

describe('outcomeHint', () => {
  it('says the agent drafts visit times for your OK when you took the client over', () => {
    expect(outcomeHint('book_visit', false)).toBe('The agent texts visit times and books one.')
    expect(outcomeHint('book_visit', true)).toBe('The agent drafts visit times for your OK.')
    expect(outcomeHint('not_fit', true)).toBe('The agent writes a polite note for your OK.')
  })
})

describe('callOutcomeNote', () => {
  it('says the agent drafts visit times for your OK when you took the client over', () => {
    expect(callOutcomeNote('book_visit', { needsOwner: false, already: false }, { handling: true }).body)
      .toBe('The agent will draft visit times for your OK.')
  })

  it('tells the owner to text them himself when no agent will follow up', () => {
    expect(callOutcomeNote('book_visit', { needsOwner: true, already: false })).toEqual({
      title: 'Marked: Book a visit',
      body: 'No agent will follow up on this one. Text them yourself.'
    })
  })

  it('shows the earlier outcome when it was already recorded', () => {
    expect(callOutcomeNote('not_fit', { needsOwner: false, already: true })).toEqual({
      title: 'Already marked: Not a fit',
      body: 'Nothing new was started.'
    })
  })

  it('says what the agent does next', () => {
    expect(callOutcomeNote('book_visit', { needsOwner: false, already: false }).body).toBe('The agent will text them visit times.')
    expect(callOutcomeNote('not_fit', { needsOwner: false, already: false }).body).toBe('The agent is writing a short, polite note. It waits for your OK.')
  })
})

// ---------------------------------------------------------------------------
// The call outcome panel on a lead
// ---------------------------------------------------------------------------

describe('loadClientCalls', () => {
  const appt = (id: string, mode: string, extra: Record<string, unknown> = {}) =>
    ({ id, start_at: '2026-12-01T16:00:00Z', status: 'booked', call_outcome: null, bridge_skipped: null, fh_booking_types: { location_mode: mode }, ...extra })

  it("reads each phone call's bridge call: connected only when the owner pressed 1 and the customer picked up", async () => {
    answers.push({ data: [appt('a-connected', 'phone'), appt('a-declined', 'phone'), appt('a-no-answer', 'phone'), appt('a-ringing', 'phone'),
      appt('a-none', 'phone'), appt('a-visit', 'at_client_address'), appt('a-skipped', 'phone', { bridge_skipped: 'quiet_hours' })], error: null })
    answers.push({ data: [
      { message_id: 'm-1', payload: { appointment_id: 'a-connected' } }, { message_id: 'm-2', payload: { appointment_id: 'a-declined' } },
      { message_id: 'm-3', payload: { appointment_id: 'a-no-answer' } }, { message_id: 'm-4', payload: { appointment_id: 'a-ringing' } },
    ], error: null })
    answers.push({ data: [
      { id: 'm-1', status: 'delivered', call_status: 'connecting' }, { id: 'm-2', status: 'delivered', call_status: 'declined' },
      { id: 'm-3', status: 'undelivered', call_status: 'no-answer' }, { id: 'm-4', status: 'sending', call_status: null },
    ], error: null })
    const list = await loadClientCalls('org-parker', 'cl-maple')
    expect(Object.fromEntries(list.map((a) => [a.id, a.bridge_connected]))).toEqual({
      'a-connected': true, 'a-declined': false, 'a-no-answer': false, 'a-ringing': null, 'a-none': null, 'a-visit': null, 'a-skipped': null,
    })
    expect(String(calls(0, 'select')[0][1])).toContain('bridge_skipped')
    expect(calls(1, 'from')).toEqual([['from', 'fh_outbox']])
    expect(calls(1, 'eq')).toEqual([['eq', 'org_id', 'org-parker'], ['eq', 'kind', 'call']])
    expect(calls(1, 'in')).toEqual([['in', 'payload->>appointment_id', ['a-connected', 'a-declined', 'a-no-answer', 'a-ringing', 'a-none']]])
    expect(calls(2, 'from')).toEqual([['from', 'fh_messages']])
    expect(calls(2, 'in')).toEqual([['in', 'id', ['m-1', 'm-2', 'm-3', 'm-4']]])
  })

  it('a bridge lookup that fails leaves every call unknown, so the panel still asks', async () => {
    answers.push({ data: [appt('a-1', 'phone')], error: null })
    answers.push({ data: null, error: { message: 'permission denied' } })
    expect((await loadClientCalls('org-parker', 'cl-maple')).map((a) => a.bridge_connected)).toEqual([null])
  })
})

describe('callNeedingOutcome', () => {
  const phone = { location_mode: 'phone' }
  const call = (partial: Record<string, unknown>) => ({
    id: 'appt-1', start_at: '2026-12-01T16:00:00Z', status: 'booked', call_outcome: null, fh_booking_types: phone, ...partial
  })
  const at = (iso: string) => Date.parse(iso)

  it('shows only once the phone call start time has passed', () => {
    expect(callNeedingOutcome([call({})], at('2026-12-01T15:59:00Z'))).toBeNull()
    expect(callNeedingOutcome([call({})], at('2026-12-01T16:00:00Z'))?.id).toBe('appt-1')
    expect(callNeedingOutcome([call({})], at('2026-12-01T19:00:00Z'))?.id).toBe('appt-1')
  })

  it('hides once an outcome is set', () => {
    expect(callNeedingOutcome([call({ call_outcome: 'book_visit' })], at('2026-12-01T19:00:00Z'))).toBeNull()
  })

  it('never shows for a visit or a cancelled call', () => {
    expect(callNeedingOutcome([call({ fh_booking_types: { location_mode: 'at_client_address' } })], at('2026-12-01T19:00:00Z'))).toBeNull()
    expect(callNeedingOutcome([call({ fh_booking_types: null })], at('2026-12-01T19:00:00Z'))).toBeNull()
    expect(callNeedingOutcome([call({ status: 'cancelled' })], at('2026-12-01T19:00:00Z'))).toBeNull()
  })

  it('never brings back an older unmarked call after a newer call is marked', () => {
    const list = [
      call({ id: 'old', start_at: '2026-11-28T16:00:00Z' }),
      call({ id: 'latest', start_at: '2026-12-01T16:00:00Z', call_outcome: 'not_fit' })
    ]
    expect(callNeedingOutcome(list, at('2026-12-01T19:00:00Z'))).toBeNull()
  })

  it('looks only at booked, confirmed or completed calls', () => {
    expect(callNeedingOutcome([call({ status: 'completed' })], at('2026-12-01T19:00:00Z'))?.id).toBe('appt-1')
    expect(callNeedingOutcome([call({ status: 'confirmed' })], at('2026-12-01T19:00:00Z'))?.id).toBe('appt-1')
    for (const status of ['cancelled', 'rescheduled', 'no_show']) {
      expect(callNeedingOutcome([call({ status })], at('2026-12-01T19:00:00Z'))).toBeNull()
    }
    // A newer rescheduled call does not hide the older one that happened.
    const list = [call({ id: 'held', start_at: '2026-12-01T15:00:00Z' }), call({ id: 'moved', start_at: '2026-12-01T16:00:00Z', status: 'rescheduled' })]
    expect(callNeedingOutcome(list, at('2026-12-01T19:00:00Z'))?.id).toBe('held')
  })

  // A call that never connected is not asked about: the bridge was skipped
  // (no owner phone, quiet hours, too late and so on), or the bridge call
  // ended without the owner pressing 1 and the customer picking up.
  it('never asks about a call that never connected', () => {
    const now = at('2026-12-01T19:00:00Z')
    expect(callNeedingOutcome([call({ bridge_skipped: 'no_owner_phone' })], now)).toBeNull()
    expect(callNeedingOutcome([call({ bridge_connected: false })], now)).toBeNull()
    expect(callNeedingOutcome([call({ bridge_connected: true })], now)?.id).toBe('appt-1')
    expect(callNeedingOutcome([call({ bridge_connected: null })], now)?.id).toBe('appt-1')
    // A missed call booked again: the newer one that connected is the one asked about, and before it happens nothing is.
    const missed = call({ id: 'missed', start_at: '2026-12-01T16:00:00Z', bridge_connected: false })
    expect(callNeedingOutcome([missed, call({ id: 'again', start_at: '2026-12-02T16:00:00Z', bridge_connected: true })], at('2026-12-02T17:00:00Z'))?.id).toBe('again')
    expect(callNeedingOutcome([missed, call({ id: 'again', start_at: '2026-12-02T16:00:00Z' })], at('2026-12-01T19:00:00Z'))).toBeNull()
  })

  it('picks the latest call that has passed', () => {
    const list = [
      call({ id: 'old', start_at: '2026-11-28T16:00:00Z' }),
      call({ id: 'latest', start_at: '2026-12-01T16:00:00Z' }),
      call({ id: 'future', start_at: '2026-12-03T16:00:00Z' })
    ]
    expect(callNeedingOutcome(list, at('2026-12-01T19:00:00Z'))?.id).toBe('latest')
  })
})

// ---------------------------------------------------------------------------
// Review fixes: who sees it, what blocks Send, names
// ---------------------------------------------------------------------------

describe('agentsOn', () => {
  it('is on only with the engine on and an owner alert phone set, so every other company is unchanged', () => {
    expect(agentsOn({ engine_enabled: true, owner_alert_phone: '+16294019356' })).toBe(true)
    expect(agentsOn({ engine_enabled: true, owner_alert_phone: null })).toBe(false)
    expect(agentsOn({ engine_enabled: true, owner_alert_phone: '  ' })).toBe(false)
    expect(agentsOn({ engine_enabled: false, owner_alert_phone: '+16294019356' })).toBe(false)
    expect(agentsOn(null)).toBe(false)
  })
})

describe('ownerNameWords', () => {
  it('takes the first and last name as the worker does, leaving out company words, suffixes and initials', () => {
    expect(ownerNameWords('Jesse Parker', 'Parker Construction Company')).toEqual(['Jesse'])
    expect(ownerNameWords('Jesse L. Parker Jr.', 'Shyld Roofing Co.')).toEqual(['Jesse', 'Parker'])
    expect(ownerNameWords(null, 'Parker')).toEqual([])
  })
})

describe('sendBlock', () => {
  const base = { text: 'See you then.', original: 'See you then.', holdReason: null, ownerNames: ['Jesse'], needsTimeEdit: false }

  it('blocks a text that names the owner, as a whole word in any case, after NFKC and format characters are cleaned', () => {
    expect(sendBlock({ ...base, text: 'Jesse will call you.' })).toBe('name')
    expect(sendBlock({ ...base, text: 'JESSE will call you.' })).toBe('name')
    expect(sendBlock({ ...base, text: 'Je\u200Bsse will call you.' })).toBe('name')
    expect(sendBlock({ ...base, text: '\uFF2Aesse will call you.' })).toBe('name')
    expect(sendBlock({ ...base, text: 'Jessenia will call you.' })).toBeNull()
  })

  it('blocks a price', () => {
    expect(sendBlock({ ...base, text: 'It runs about $ 4,000.' })).toBe('price')
    expect(sendBlock({ ...base, text: 'It runs about $4,000.' })).toBe('price')
    expect(sendBlock({ ...base, text: 'Pricing comes on the call.' })).toBeNull()
  })

  it('blocks a text that promises an unbooked time until it is edited', () => {
    const held = { ...base, holdReason: 'message confirms a time that was not booked' }
    expect(sendBlock(held)).toBe('time')
    expect(sendBlock({ ...held, text: 'What time works for a call?' })).toBeNull()
    expect(sendBlock({ ...base, needsTimeEdit: true })).toBe('time')
  })

  it('blocks an empty text first', () => {
    expect(sendBlock({ ...base, text: '  ' })).toBe('empty')
  })

  it('says what to change, in plain words', () => {
    expect(sendBlockLine('name', { viewerIsOwner: true })).toBe('Take your name out to send. Customers only hear "our team."')
    expect(sendBlockLine('name', { viewerIsOwner: false })).toBe("Take the owner's name out to send.")
    expect(sendBlockLine('price', { viewerIsOwner: true })).toBe('Take the price out to send.')
    expect(sendBlockLine('time', { viewerIsOwner: true })).toBe('Change the time in the text to send it.')
    expect(sendBlockLine('empty', { viewerIsOwner: true })).toBe('Write the text before sending.')
  })
})

describe('callName', () => {
  it('uses a person first name and a company whole', () => {
    expect(callName('Dana Whitfield')).toBe('Dana')
    expect(callName('Oak Hollow Properties')).toBe('Oak Hollow Properties')
    expect(callName('ABC Construction LLC')).toBe('ABC Construction LLC')
    expect(callName('Grace Church')).toBe('Grace Church')
    expect(callName('Marisol')).toBe('Marisol')
  })
})

describe('bookingPassed', () => {
  it('is true once the booking time is behind us', () => {
    const now = Date.parse('2026-12-01T16:00:00Z')
    expect(bookingPassed({ bookingTypeKey: 'phone_call', start: '2026-12-01T15:30:00Z' }, now)).toBe(true)
    expect(bookingPassed({ bookingTypeKey: 'phone_call', start: '2026-12-01T16:30:00Z' }, now)).toBe(false)
    expect(bookingPassed({ bookingTypeKey: 'phone_call', start: 'soon' }, now)).toBe(false)
  })
})

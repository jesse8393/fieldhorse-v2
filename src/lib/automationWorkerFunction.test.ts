import { describe, expect, it, vi } from 'vitest'
import { edgeRuntime } from './edgeRuntimeTestUtils'

const row = { id: 'outbox', org_id: 'company', client_id: 'client', message_id: 'message', agent_run_id: 'run', payload: {}, attempts: 1 }
const inbound = (body: string, day: number) => ({ channel: 'sms', direction: 'inbound', body, created_at: `2026-10-${day}T12:00:00Z` })

// The worker reads the clock through its own Date, so agent runs see a fixed
// moment: Wednesday December 2 2026, noon Central (18:00 UTC).
const NOW = Date.parse('2026-12-02T18:00:00Z')
class FixedDate extends Date {
  constructor(...args: any[]) { super(...((args.length ? args : [NOW]) as [number])) }
  static now() { return NOW }
}
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const agentText = (minutes: number) => ({ channel: 'sms', direction: 'outbound', sent_by_kind: 'agent', created_at: minutesAgo(minutes) })
const clientText = (minutes: number) => ({ channel: 'sms', direction: 'inbound', sent_by_kind: null, created_at: minutesAgo(minutes) })
// fh_booking_slots returns timestamptz values the way jsonb prints them.
const slotAt = (iso: string) => ({ start: iso.replace('.000Z', '+00:00'), end: iso, label: 'from the database' })
const slotList = (...isos: string[]) => ({ timezone: 'America/Chicago', slots: isos.map(slotAt) })
const callSlots = slotList('2026-12-03T15:00:00.000Z', '2026-12-03T15:30:00.000Z', '2026-12-03T16:00:00.000Z', '2026-12-03T16:30:00.000Z', '2026-12-03T17:00:00.000Z', '2026-12-03T17:30:00.000Z', '2026-12-03T18:00:00.000Z', '2026-12-03T18:30:00.000Z')
const visitSlots = slotList('2026-12-04T14:00:00.000Z', '2026-12-10T14:00:00.000Z')
const PRICE_LINE = 'Every project is different, so pricing gets covered on your call with a Parker representative.'
const propose = (body: string) => ({ type: 'tool_use', name: 'propose_message', input: { channel: 'sms', body } })

type AgentOptions = {
  history?: any[]; historyError?: boolean; countError?: boolean; escalation?: boolean; run?: Record<string, unknown>; content?: any[]
  agent?: Record<string, unknown>; guardrails?: Record<string, unknown>; ctx?: Record<string, any>
  today?: any[]; tags?: string[]; tagsError?: boolean
  owners?: { user_id: string; full_name: string | null }[]; ownersError?: boolean
  slots?: Record<string, unknown>; bookError?: string; rejectDuringModel?: boolean
}
function agentFixture(options: AgentOptions = {}) {
  const run = { id: 'run', org_id: 'company', client_id: 'client', agent_id: 'agent', status: 'pending', mode: 'auto', ...options.run }
  const state = { status: run.status as string }
  const ctx = options.ctx ?? {
    client: { id: 'client', name: 'Mary Smith', phone: '+16155550100', email: 'mary@example.test', address: '12 Main St, Murfreesboro', tags: [] },
    job: {},
    lead: { id: 'lead-1', title: 'Back deck repair', notes: 'Soft boards near the steps', source: 'website', status: 'open', created_at: '2026-12-02T15:00:00Z' },
    company: { name: 'Parker Construction Co.', public_key: 'pk_parker', timezone: 'America/Chicago' }
  }
  const owners = options.owners ?? [{ user_id: 'owner-user', full_name: 'Jesse Parker' }]
  const rpc = vi.fn(async (fn: string, args: any) => {
    if (fn === 'fh_client_ctx') return { data: ctx, error: null }
    if (fn === 'fh_booking_slots') return { data: options.slots?.[args.p_type_key] ?? { timezone: 'America/Chicago', slots: [] }, error: null }
    if (fn === 'fh_book_appointment') return options.bookError ? { data: null, error: { message: options.bookError } } : { data: { ok: true, appointment_id: 'appointment' }, error: null }
    if (fn === 'fh_agent_run_approve') { state.status = 'executed'; return { data: 'message', error: null } }
    return { data: 'fixture', error: null }
  })
  const writes: any[] = []
  const queries: any[] = []
  const fail = { data: null, error: { message: 'unavailable' } }
  const respond = (q: any) => {
    if (q.table === 'fh_agent_runs') {
      if (!q.patch) return { data: { ...run, status: state.status }, error: null }
      // An update names the status it expects; a run that moved on matches no row.
      if ('status' in q.filters && q.filters.status !== state.status) return { data: null, error: null }
      writes.push(q.patch)
      if (q.patch.status) state.status = q.patch.status
      return { data: { id: 'run' }, error: null }
    }
    if (q.table === 'fh_agents') return { data: { id: 'agent', status: 'active', name: 'Fixture', autonomy: 'auto', tools: [], guardrails: { escalate_keywords: ['lawyer'], max_messages_per_client_per_day: 3, ...options.guardrails }, ...options.agent }, error: null }
    if (q.table === 'fh_messages') {
      if (q.columns.includes('body')) return options.historyError ? fail : { data: options.history ?? [inbound('hello', 31)], error: null }
      const today = options.today ?? []
      if (q.head) return options.countError ? { count: null, ...fail } : { count: today.filter((m) => m.direction === 'outbound' && m.sent_by_kind === 'agent').length, error: null }
      return options.countError ? fail : { data: today, error: null }
    }
    if (q.table === 'fh_client_tags') return options.tagsError ? fail : { data: (options.tags ?? []).filter((t) => !('tag' in q.filters) || t === q.filters.tag).map((tag) => ({ tag })), error: null }
    if (q.table === 'org_members') return options.ownersError ? fail : { data: owners.map(({ user_id }) => ({ user_id })), error: null }
    if (q.table === 'profiles') return { data: owners, error: null }
    return { data: null, error: null }
  }
  const from = (table: string) => {
    const q: any = { table, columns: '', head: false, filters: {} as Record<string, unknown>, patch: undefined }
    queries.push(q)
    const query: any = {
      select: (columns: string, opts: any) => { q.columns = columns; q.head = !!opts?.head; return query },
      update: (value: any) => { q.patch = value; return query },
      eq: (column: string, value: unknown) => { q.filters[column] = value; return query },
      in: (column: string, value: unknown) => { q.filters[column] = value; return query },
      is: (column: string, value: unknown) => { q.filters[column] = value; return query },
      neq: () => query, order: () => query, gte: () => query, lt: () => query, limit: () => query, single: () => query, maybeSingle: () => query,
      then: (resolve: any, reject: any) => Promise.resolve().then(() => respond(q)).then(resolve, reject)
    }
    return query
  }
  const content: any[] = options.content ?? [{ type: 'tool_use', name: 'propose_message', input: { channel: 'sms', body: 'A draft reply' } }]
  if (options.escalation) content.push({ type: 'tool_use', name: 'escalate', input: { summary: 'Owner review required' } } as any)
  const fetch = vi.fn(async (_url: string, _init: any) => {
    if (options.rejectDuringModel) state.status = 'rejected'
    return new Response(JSON.stringify({ content }), { status: 200 })
  })
  const runtime = edgeRuntime({ ANTHROPIC_API_KEY: 'fixture' }, { fetch, Date: FixedDate })
  const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
  const calls = (name: string) => rpc.mock.calls.filter(([fn]) => fn === name).map(([, args]) => args)
  const request = () => JSON.parse(fetch.mock.calls[0][1].body)
  const prompt = (): string => request().messages[0].content
  const proposed = () => writes.find((w) => w.status === 'proposed')
  return { worker, db: { from, rpc }, rpc, fetch, writes, queries, state, calls, request, prompt, proposed }
}

describe('automation worker guardrails', () => {
  it('checks the most recent client message without reversing the original history', async () => {
    const history = [inbound('Please speak to my lawyer', 31), inbound('Hello', 30)]
    const fixture = agentFixture({ history })
    const result = await fixture.worker.runAgent(fixture.db, row)
    expect(result.result).toEqual({ status: 'proposed', reason: 'escalation keyword in last client message' })
    expect(history[0].body).toContain('lawyer')
    expect(fixture.rpc.mock.calls.some(([name]) => name === 'fh_agent_run_approve')).toBe(false)
  })

  it('keeps a reply as a draft when the daily limit cannot be verified', async () => {
    const fixture = agentFixture({ countError: true })
    expect((await fixture.worker.runAgent(fixture.db, row)).result.reason).toBe('could not verify daily agent message cap')
    expect(fixture.rpc.mock.calls.some(([name]) => name === 'fh_agent_run_approve')).toBe(false)
  })

  it('does not call the model if conversation history fails to load', async () => {
    const fixture = agentFixture({ historyError: true })
    await expect(fixture.worker.runAgent(fixture.db, row)).rejects.toThrow('conversation lookup failed')
    expect(fixture.fetch).not.toHaveBeenCalled()
  })

  it('requires review when the model escalates alongside a proposed message', async () => {
    const fixture = agentFixture({ escalation: true })
    expect((await fixture.worker.runAgent(fixture.db, row)).result.reason).toBe('agent requested owner review')
    expect(fixture.rpc.mock.calls.some(([name]) => name === 'fh_agent_run_approve')).toBe(false)
  })

  it('retains the configured automatic path when all guards pass', async () => {
    const fixture = agentFixture()
    expect((await fixture.worker.runAgent(fixture.db, row)).result.status).toBe('auto_executed')
    expect(fixture.rpc.mock.calls.filter(([name]) => name === 'fh_agent_run_approve')).toHaveLength(1)
  })

  // dead-ends-7: the owner's alerts open the client's conversation, not the
  // whole Inbox. A run with no conversation keeps the client link, which
  // the Inbox opens as that client's conversation.
  it('links each alert to the client\'s conversation', async () => {
    const links = (f: ReturnType<typeof agentFixture>) => f.rpc.mock.calls
      .filter((c: any[]) => c[0] === 'fh_notify_org').map((c: any[]) => c[1]?.p_link)
    const draft = agentFixture({ run: { conversation_id: 'conv-1', mode: 'draft' } })
    await draft.worker.runAgent(draft.db, row)
    expect(links(draft)).toEqual(['/inbox/conv-1'])

    const escalated = agentFixture({
      run: { conversation_id: 'conv-1' },
      content: [
        { type: 'tool_use', name: 'create_task', input: { text: 'Call back about the price' } },
        { type: 'tool_use', name: 'escalate', input: { summary: 'Price question' } }
      ]
    })
    expect((await escalated.worker.runAgent(escalated.db, row)).result.status).toBe('escalated')
    expect(links(escalated)).toEqual(['/inbox/conv-1', '/inbox/conv-1'])

    const loose = agentFixture({ run: { mode: 'draft' } })
    await loose.worker.runAgent(loose.db, row)
    expect(links(loose)).toEqual(['/inbox?client=client'])
  })

  it('rejects a message from another company or customer before provider access', async () => {
    const runtime = edgeRuntime()
    const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
    for (const message of [{ org_id: 'foreign', client_id: 'client' }, { org_id: 'company', client_id: 'other' }]) {
      const query: any = { select: () => query, eq: () => query, single: async () => ({ data: message, error: null }) }
      await expect(worker.loadMessage({ from: () => query }, row)).rejects.toThrow('outbox context')
    }
  })

  // Owner alerts (fh_owner_alert) live only in the outbox: no message row, the
  // text and both numbers in the payload.
  describe('owner alert texts', () => {
    const alert = { ...row, message_id: null, client_id: null, payload: { to: '+16294019356', from: '+16155550199', body: 'New lead: Mary Smith.\nhttps://fieldhorse.app/leads/1', owner_alert: true, alert_kind: 'new_lead' } }
    const twilio = { TWILIO_ACCOUNT_SID: 'ACfixture', TWILIO_AUTH_TOKEN: 'fixture' }
    function smsFixture(response: { status: number; body: Record<string, unknown> }, env: Record<string, string> = twilio) {
      const fetch = vi.fn(async (_url: string, _init: any) => new Response(JSON.stringify(response.body), { status: response.status }))
      const runtime = edgeRuntime(env, { fetch })
      const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
      const tables: string[] = []
      const updates: any[] = []
      const query: any = { update: (value: any) => { updates.push(value); return query }, eq: async () => ({ error: null }) }
      const db = { from: vi.fn((table: string) => { tables.push(table); return query }) }
      return { worker, fetch, db, tables, updates }
    }

    it('sends an owner alert straight from its payload without a message lookup', async () => {
      const f = smsFixture({ status: 201, body: { sid: 'SMfixture', status: 'queued' } })
      const result = await f.worker.sendSms(f.db, alert)
      expect(result.result).toEqual({ provider: 'twilio', provider_message_id: 'SMfixture', provider_status: 'queued', status: 'sent' })
      expect(f.db.from).not.toHaveBeenCalled()
      expect(f.fetch).toHaveBeenCalledTimes(1)
      const [url, init] = f.fetch.mock.calls[0]
      expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/ACfixture/Messages.json')
      const form = new URLSearchParams(init.body)
      expect(form.get('To')).toBe('+16294019356')
      expect(form.get('From')).toBe('+16155550199')
      expect(form.get('Body')).toBe('New lead: Mary Smith.\nhttps://fieldhorse.app/leads/1')
      expect(form.has('MediaUrl')).toBe(false)
    })

    it('treats Twilio errors on an owner alert as it does for any text', async () => {
      const stopped = smsFixture({ status: 400, body: { code: 21610, message: 'Attempt to send to unsubscribed recipient' } })
      await expect(stopped.worker.sendSms(stopped.db, alert)).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('21610') })
      const busy = smsFixture({ status: 500, body: { code: 20500, message: 'Internal error' } })
      const error = await busy.worker.sendSms(busy.db, alert).catch((e: any) => e)
      expect(error.message).toContain('twilio 500')
      expect(error.retryable).not.toBe(false)
      const noNumber = smsFixture({ status: 201, body: { sid: 'SMx' } })
      await expect(noNumber.worker.sendSms(noNumber.db, { ...alert, payload: { ...alert.payload, to: 'not a phone' } })).rejects.toMatchObject({ retryable: false })
      expect(noNumber.fetch).not.toHaveBeenCalled()
    })

    it('waits for Twilio to be configured without touching any message', async () => {
      const f = smsFixture({ status: 201, body: {} }, {})
      expect(await f.worker.sendSms(f.db, alert)).toEqual({ deferred: true })
      expect(f.tables).toEqual(['fh_outbox'])
      expect(f.fetch).not.toHaveBeenCalled()
    })

    it('fails a text job with no message that is not an owner alert, before any provider access', async () => {
      for (const payload of [{ to: '+16155550100', from: '+16155550199', body: 'Hi' }, { ...alert.payload, owner_alert: 'true' }]) {
        const f = smsFixture({ status: 201, body: { sid: 'SMx' } })
        await expect(f.worker.sendSms(f.db, { ...alert, payload })).rejects.toMatchObject({ retryable: false, message: 'text job has no message' })
        expect(f.fetch).not.toHaveBeenCalled()
        expect(f.db.from).not.toHaveBeenCalled()
      }
    })
  })

  it('rejects unsigned worker requests before creating a service client', async () => {
    const runtime = edgeRuntime()
    const response = await runtime.endpoint('automation-worker')(new Request('https://example.test/worker', { method: 'POST' }))
    expect(response.status).toBe(401)
    expect(runtime.createClient).not.toHaveBeenCalled()
  })
})

describe('agent booking tools', () => {
  const caller = { agent: { tools: ['propose_message', 'escalate', 'book_call'] }, slots: { phone_call: callSlots } }
  const offered = '2026-12-03T15:30:00+00:00'

  it('offers book_call and book_visit only to an agent that lists them', async () => {
    const plain = agentFixture()
    await plain.worker.runAgent(plain.db, row)
    expect(plain.request().tools.map((t: any) => t.name)).not.toContain('book_call')
    expect(plain.request().tools.map((t: any) => t.name)).not.toContain('book_visit')
    expect(plain.calls('fh_booking_slots')).toHaveLength(0)
    expect(plain.prompt()).not.toContain('AVAILABLE CALL TIMES')

    const booker = agentFixture({ agent: { tools: ['propose_message', 'book_call', 'book_visit'] }, slots: { phone_call: callSlots, free_estimate: visitSlots } })
    await booker.worker.runAgent(booker.db, row)
    const tools = booker.request().tools.map((t: any) => t.name)
    expect(tools).toEqual(expect.arrayContaining(['book_call', 'book_visit']))
    expect(booker.calls('fh_booking_slots').map((a: any) => [a.p_org_public_key, a.p_type_key])).toEqual([['pk_parker', 'phone_call'], ['pk_parker', 'free_estimate']])
  })

  it('lists the first six call times in the next seven days in Central time', async () => {
    const f = agentFixture(caller)
    await f.worker.runAgent(f.db, row)
    const prompt = f.prompt()
    const section = prompt.slice(prompt.indexOf('AVAILABLE CALL TIMES'))
    expect(section).toContain('Thu, Dec 3, 9:00 AM')
    expect(section).toContain('Thu, Dec 3, 11:30 AM')
    expect(section).not.toContain('Thu, Dec 3, 12:00 PM')
    expect(section).not.toContain('3:00 PM')
    expect(section).toContain('2026-12-03T15:00:00.000Z')
    expect(section).not.toContain('2026-12-03T18:00:00.000Z')
    expect(prompt).not.toContain('AVAILABLE VISIT TIMES')
    // The model copies these labels into texts, so they carry no dash of any kind.
    const labels = section.split('\n').filter((line) => /^\d+\. /.test(line)).map((line) => line.split(', start ')[0])
    expect(labels).toHaveLength(6)
    for (const label of labels) expect(label).not.toMatch(/[\u002d\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/)
  })

  it('lists visit times for a book_visit agent, dropping any past seven days', async () => {
    const f = agentFixture({ agent: { tools: ['propose_message', 'book_visit'] }, slots: { free_estimate: visitSlots } })
    await f.worker.runAgent(f.db, row)
    const prompt = f.prompt()
    expect(prompt).toContain('AVAILABLE VISIT TIMES')
    expect(prompt).toContain('Fri, Dec 4, 8:00 AM')
    expect(prompt).not.toContain('Dec 10')
    expect(prompt).not.toContain('2026-12-10')
  })

  it('book_call books in auto mode, before the message goes out', async () => {
    const f = agentFixture({ ...caller, content: [propose('You are all set for Thursday at 9:30.'), { type: 'tool_use', name: 'book_call', input: { start: offered } }] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    const [booking] = f.calls('fh_book_appointment')
    expect(booking).toMatchObject({ p_org_public_key: 'pk_parker', p_type_key: 'phone_call', p_name: 'Mary Smith', p_phone: '+16155550100' })
    expect(Date.parse(booking.p_start)).toBe(Date.parse(offered))
    const order = f.rpc.mock.calls.map(([fn]) => fn)
    expect(order.indexOf('fh_book_appointment')).toBeLessThan(order.indexOf('fh_agent_run_approve'))
    // fh_agent_run_approve applies book actions, so the run it approves carries none.
    expect(f.proposed().proposal.actions.some((a: any) => a.type === 'book')).toBe(false)
    expect(f.calls('fh_agent_run_approve')).toHaveLength(1)
  })

  it('book_call with an unlisted time is refused and stays a draft', async () => {
    const f = agentFixture({ ...caller, content: [propose('See you Thursday at 7.'), { type: 'tool_use', name: 'book_call', input: { start: '2026-12-03T13:00:00Z' } }] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'time not offered' })
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    expect(f.proposed().proposal.actions.some((a: any) => a.type === 'book')).toBe(false)
  })

  it('a time past the first six is not offered either', async () => {
    const f = agentFixture({ ...caller, content: [propose('Thursday at noon works.'), { type: 'tool_use', name: 'book_call', input: { start: '2026-12-03T18:00:00Z' } }] })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('time not offered')
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
  })

  it('a booking that does not auto send is stored as a proposal action', async () => {
    const f = agentFixture({
      run: { mode: 'draft' }, agent: { tools: ['propose_message', 'book_visit'] }, slots: { free_estimate: visitSlots },
      content: [propose('Friday morning it is.'), { type: 'tool_use', name: 'book_visit', input: { start: '2026-12-04T14:00:00.000Z' } }]
    })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('proposed')
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.proposed().proposal.actions).toContainEqual({ type: 'book', booking_type_key: 'free_estimate', start: '2026-12-04T14:00:00.000Z' })
  })

  it('a time the calendar no longer allows keeps the draft and its booking for approval', async () => {
    const f = agentFixture({ ...caller, bookError: 'slot no longer available', content: [propose('You are set for Thursday.'), { type: 'tool_use', name: 'book_call', input: { start: offered } }] })
    const result = (await f.worker.runAgent(f.db, row)).result
    expect(result.status).toBe('proposed')
    expect(result.reason).toContain('slot no longer available')
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    const saved = f.writes.filter((w) => w.proposal).at(-1)
    expect(saved.proposal.actions).toContainEqual({ type: 'book', booking_type_key: 'phone_call', start: '2026-12-03T15:30:00.000Z' })
    expect(f.state.status).toBe('proposed')
  })

  it('passes the client\'s open lead into the prompt', async () => {
    const f = agentFixture()
    await f.worker.runAgent(f.db, row)
    expect(f.prompt()).toContain('"lead":{"id":"lead-1","title":"Back deck repair"')
  })
})

describe('agent daily text limits', () => {
  const limits = { guardrails: { max_messages_per_client_per_day: 3, max_agent_texts_per_client_per_day: 10 } }
  const approved = (f: ReturnType<typeof agentFixture>) => f.calls('fh_agent_run_approve').length

  it('three agent started texts today hold the next one the agent starts', async () => {
    const f = agentFixture({ ...limits, today: [agentText(200), agentText(150), agentText(100)] })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('daily agent message cap reached')
    expect(approved(f)).toBe(0)
  })

  it('a reply inside an hour does not count toward 3', async () => {
    const f = agentFixture({ ...limits, today: [agentText(200), agentText(150), agentText(100), clientText(10)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(approved(f)).toBe(1)
  })

  it('replies sent earlier today do not count toward 3', async () => {
    const today = [clientText(300), agentText(298), clientText(250), agentText(249), clientText(200), agentText(199)]
    const f = agentFixture({ ...limits, today })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
  })

  it('texts from before midnight Central do not count', async () => {
    // 13 hours ago is 11 pm Tuesday Central.
    const f = agentFixture({ ...limits, today: [agentText(13 * 60), agentText(13 * 60 - 5), agentText(13 * 60 - 10)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
  })

  it('a ceiling of 10 holds even a reply', async () => {
    const today = [...Array.from({ length: 10 }, (_, i) => agentText(50 - i * 4)), clientText(2)]
    const f = agentFixture({ ...limits, today })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('daily agent text ceiling reached')
    expect(approved(f)).toBe(0)
  })
})

describe('agent owner name guard', () => {
  it('a draft that names the owner is held', async () => {
    for (const body of ['Jesse will call you tomorrow.', 'Thanks! jesse here.', 'Talk soon, JESSE']) {
      const f = agentFixture({ content: [propose(body)] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'draft names the owner' })
      expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    }
  })

  it('reads the owner from org_members and their profile', async () => {
    const f = agentFixture({ owners: [{ user_id: 'u1', full_name: 'Sam Rivers' }], content: [propose('Mr. Rivers will text you.')] })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('draft names the owner')
    const members = f.queries.find((q) => q.table === 'org_members')
    expect(members.filters).toMatchObject({ org_id: 'company', role: 'owner', revoked_at: null })
    expect(f.queries.find((q) => q.table === 'profiles').filters).toMatchObject({ user_id: ['u1'] })
  })

  it('matches whole words only', async () => {
    const f = agentFixture({ content: [propose('Jessenia from our team will text you.')] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
  })

  it('the exact price line auto sends', async () => {
    const f = agentFixture({ content: [propose(PRICE_LINE)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.calls('fh_agent_run_approve')).toHaveLength(1)
  })

  it('an empty or one letter owner name holds nothing', async () => {
    // An initial must not match the words "I" and "A" in the draft.
    for (const owners of [[{ user_id: 'u1', full_name: '' }], [{ user_id: 'u1', full_name: null }], [{ user_id: 'u1', full_name: 'I' }], [{ user_id: 'u1', full_name: 'A. Smith' }], [{ user_id: 'u1', full_name: ' . ' }]]) {
      const f = agentFixture({ owners, content: [propose('I can help. A team member will call you.')] })
      expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    }
  })

  it('holds the draft when the owner name cannot be read', async () => {
    const f = agentFixture({ ownersError: true })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('could not verify owner name')
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
  })
})

describe('agent runs the owner took back', () => {
  it('a run rejected during the model call sends and books nothing', async () => {
    const f = agentFixture({ rejectDuringModel: true, agent: { tools: ['propose_message', 'book_call'] }, slots: { phone_call: callSlots },
      content: [propose('You are set for Thursday.'), { type: 'tool_use', name: 'book_call', input: { start: '2026-12-03T15:00:00Z' } }] })
    const result = await f.worker.runAgent(f.db, row)
    expect(result.result.skipped).toBeTruthy()
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.calls('fh_notify_org')).toHaveLength(0)
    expect(f.state.status).toBe('rejected')
  })

  it('saves a run only while it has the status the worker expects', async () => {
    const f = agentFixture()
    await f.worker.runAgent(f.db, row)
    const updates = f.queries.filter((q) => q.table === 'fh_agent_runs' && q.patch)
    expect(updates.map((q) => [q.filters.status, q.patch.status])).toEqual([['pending', 'running'], ['running', 'proposed'], ['executed', 'auto_executed']])
  })

  it('a client tagged owner_handling gets no auto send and no booking', async () => {
    const f = agentFixture({ tags: ['owner_handling'], agent: { tools: ['propose_message', 'book_call'] }, slots: { phone_call: callSlots },
      content: [propose('You are set for Thursday.'), { type: 'tool_use', name: 'book_call', input: { start: '2026-12-03T15:00:00Z' } }] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'owner is handling this client' })
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    const tagQuery = f.queries.find((q) => q.table === 'fh_client_tags')
    expect(tagQuery.filters).toMatchObject({ org_id: 'company', client_id: 'client', tag: 'owner_handling' })
  })

  it('holds the draft when the owner_handling tag cannot be read', async () => {
    const f = agentFixture({ tagsError: true })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('could not verify owner handling')
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
  })
})

describe('booked call to the owner', () => {
  const twilio = { TWILIO_ACCOUNT_SID: 'ACfixture', TWILIO_AUTH_TOKEN: 'fixture' }
  const message = { id: 'message', org_id: 'company', client_id: 'client', status: 'queued', from_address: '+16155550199', to_address: '+16155550100' }
  async function ringFor(number: { data: any; error: any }, payload: Record<string, unknown> = {}) {
    const fetch = vi.fn(async (_url: string, _init: any) => new Response(JSON.stringify({ sid: 'CAfixture', status: 'queued' }), { status: 201 }))
    const runtime = edgeRuntime(twilio, { fetch })
    const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
    const lookups: any[] = []
    const from = (table: string) => {
      const q: any = { table, filters: {} }
      lookups.push(q)
      const query: any = {
        select: () => query, eq: (c: string, v: unknown) => { q.filters[c] = v; return query },
        single: async () => ({ data: message, error: null }),
        maybeSingle: async () => number
      }
      return query
    }
    await worker.placeCall({ from }, { ...row, kind: 'call', phone_number_id: 'number', payload: { owner_to: '+16294019356', ...payload } })
    return { timeout: new URLSearchParams(fetch.mock.calls[0][1].body).get('Timeout'), lookups }
  }

  it('rings for payload.timeout_sec when the job sets it', async () => {
    expect((await ringFor({ data: { voice_timeout_sec: 15 }, error: null }, { timeout_sec: 12 })).timeout).toBe('12')
  })

  it('else rings for the sending number\'s voice_timeout_sec', async () => {
    const { timeout, lookups } = await ringFor({ data: { voice_timeout_sec: 15 }, error: null })
    expect(timeout).toBe('15')
    expect(lookups.find((q) => q.table === 'fh_phone_numbers').filters).toMatchObject({ id: 'number', org_id: 'company' })
  })

  it('else rings for 25 seconds', async () => {
    expect((await ringFor({ data: null, error: null })).timeout).toBe('25')
    expect((await ringFor({ data: null, error: { message: 'unavailable' } })).timeout).toBe('25')
    expect((await ringFor({ data: { voice_timeout_sec: null }, error: null }, { timeout_sec: 'soon' })).timeout).toBe('25')
  })
})

describe('outbound webhook boundary', () => {
  function fixture() {
    const fetch = vi.fn(async () => new Response('x'.repeat(20_000)))
    const runtime = edgeRuntime({ AUTOMATION_WEBHOOK_HOSTS: 'hooks.example.test' }, { fetch })
    return { fetch, worker: runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox }
  }
  it.each(['http://hooks.example.test/', 'https://127.0.0.1/', 'https://hooks.example.test.evil.test/', 'https://user:pass@hooks.example.test/', 'https://hooks.example.test:8080/'])('rejects an unapproved destination: %s', async (url) => {
    const { fetch, worker } = fixture()
    await expect(worker.callWebhook({}, { ...row, payload: { url } })).rejects.toThrow('not approved')
    expect(fetch).not.toHaveBeenCalled()
  })
  it('prevents redirects, sets a timeout and bounds the returned response', async () => {
    const { fetch, worker } = fixture()
    const result = await worker.callWebhook({}, { ...row, payload: { url: 'https://hooks.example.test/endpoint' } })
    expect(result.result.response).toHaveLength(500)
    expect(fetch).toHaveBeenCalledWith('https://hooks.example.test/endpoint', expect.objectContaining({ redirect: 'error', signal: expect.any(AbortSignal) }))
  })
})
